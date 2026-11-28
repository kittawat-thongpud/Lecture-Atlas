package com.lectureboard.workspace.data

import androidx.sqlite.SQLiteConnection
import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver

enum class ItemKind { BOARD, NOTE, CANVAS, PDF, HTML, SHEET }

data class WorkspaceItem(
    val id: String,
    val kind: ItemKind,
    val title: String,
    val body: String,
    val fileName: String?,
    val tagIds: Set<String>,
    val revision: Long,
    val updatedAt: Long,
)

data class WorkspaceTag(val id: String, val name: String)

data class BoardReference(
    val id: String,
    val boardId: String,
    val sourceId: String,
    val anchor: String,
)

data class WorkspaceDraft(val title: String, val body: String)

data class WorkspaceState(
    val items: List<WorkspaceItem> = emptyList(),
    val tags: List<WorkspaceTag> = emptyList(),
    val references: List<BoardReference> = emptyList(),
    val drafts: Map<String, WorkspaceDraft> = emptyMap(),
)

private val whitespace = Regex("[\\p{Z}\\s]+")
private val localFileName = Regex("[A-Za-z0-9][A-Za-z0-9._-]*")

private fun cleanTag(name: String): String =
    WorkspacePlatform.normalize(name.replace(whitespace, " ").trim())

private fun searchKey(text: String): String =
    WorkspacePlatform.normalize(cleanTag(text).lowercase())

fun WorkspaceState.hasTagNamed(name: String): Boolean {
    val key = searchKey(name)
    return tags.any { searchKey(it.name) == key }
}

fun WorkspaceState.search(
    query: String,
    tagIds: Set<String> = emptySet(),
    kind: ItemKind? = null,
): List<WorkspaceItem> {
    val words = searchKey(query).split(' ').filter(String::isNotEmpty)
    return items.filter { item ->
        if ((kind != null && item.kind != kind) || !item.tagIds.containsAll(tagIds)) return@filter false
        val title = searchKey(item.title)
        words.all { word -> word in title }
    }
}

fun WorkspaceState.suggestTags(
    query: String,
    excluding: Set<String> = emptySet(),
): List<WorkspaceTag> {
    val needle = searchKey(query)
    return tags.asSequence()
        .filter { it.id !in excluding }
        .map { it to searchKey(it.name) }
        .filter { (_, key) -> needle in key }
        .sortedWith(compareBy({ !it.second.startsWith(needle) }, { it.second }))
        .map { it.first }
        .toList()
}

class WorkspaceStore(private val path: String) {
    private val driver = BundledSQLiteDriver()

    private fun SQLiteConnection.createSchema() {
        execute(
            """
            CREATE TABLE items (
                id TEXT PRIMARY KEY NOT NULL,
                kind TEXT NOT NULL,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                file_name TEXT,
                revision INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """.trimIndent(),
        )
        execute(
            """
            CREATE TABLE tags (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                name_key TEXT NOT NULL UNIQUE
            )
            """.trimIndent(),
        )
        execute(
            """
            CREATE TABLE item_tags (
                item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
                PRIMARY KEY (item_id, tag_id)
            )
            """.trimIndent(),
        )
        execute("CREATE INDEX item_tags_by_tag ON item_tags(tag_id)")
        execute(
            """
            CREATE TABLE board_refs (
                id TEXT PRIMARY KEY NOT NULL,
                board_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                source_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                anchor TEXT NOT NULL,
                UNIQUE (board_id, source_id, anchor)
            )
            """.trimIndent(),
        )
        execute("CREATE INDEX board_refs_by_source ON board_refs(source_id)")
        execute(
            """
            CREATE TABLE drafts (
                item_id TEXT PRIMARY KEY NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                body TEXT NOT NULL
            )
            """.trimIndent(),
        )
        execute(
            """
            CREATE TABLE item_revisions (
                item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
                revision INTEGER NOT NULL,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                file_name TEXT,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (item_id, revision)
            )
            """.trimIndent(),
        )
        execute(
            """
            CREATE TABLE reference_revisions (
                board_id TEXT NOT NULL,
                revision INTEGER NOT NULL,
                reference_id TEXT NOT NULL,
                source_id TEXT NOT NULL,
                anchor TEXT NOT NULL,
                PRIMARY KEY (board_id, revision, reference_id),
                FOREIGN KEY (board_id, revision)
                    REFERENCES item_revisions(item_id, revision) ON DELETE CASCADE
            )
            """.trimIndent(),
        )
    }

    fun hasItems(): Boolean = inTransaction(write = false) {
        prepare("SELECT 1 FROM items LIMIT 1").use { it.step() }
    }

    fun read(): WorkspaceState = inTransaction(write = false) {
        val memberships = mutableMapOf<String, MutableSet<String>>()
        prepare("SELECT item_id, tag_id FROM item_tags").use { rows ->
            while (rows.step()) {
                memberships.getOrPut(rows.getText(0)) { mutableSetOf() }.add(rows.getText(1))
            }
        }
        val items = prepare("SELECT $ITEM_COLUMNS FROM items ORDER BY updated_at DESC, title, id")
            .mapRows { row -> row.item(memberships[row.getText(0)].orEmpty().toSet()) }
        val tags = prepare("SELECT id, name FROM tags ORDER BY name_key").mapRows { row ->
            WorkspaceTag(row.getText(0), row.getText(1))
        }
        val references = prepare("SELECT id, board_id, source_id, anchor FROM board_refs ORDER BY rowid").mapRows { row ->
            BoardReference(row.getText(0), row.getText(1), row.getText(2), row.getText(3))
        }
        val drafts = prepare("SELECT item_id, title, body FROM drafts").mapRows { row ->
            row.getText(0) to WorkspaceDraft(row.getText(1), row.getText(2))
        }.toMap()
        WorkspaceState(items, tags, references, drafts)
    }

    fun create(kind: ItemKind, title: String, body: String = "", fileName: String? = null): String {
        val displayTitle = requireTitle(title)
        require(fileName == null || localFileName.matches(fileName)) { "Invalid attachment name." }
        val id = WorkspacePlatform.newId()
        inTransaction {
            execute(
                "INSERT INTO items ($ITEM_COLUMNS) VALUES (?, ?, ?, ?, ?, ?, ?)",
                id, kind.name, displayTitle, body, fileName, INITIAL_REVISION, WorkspacePlatform.nowMillis(),
            )
            recordRevision(id, kind)
        }
        return id
    }

    fun saveDraft(id: String, title: String, body: String) {
        inTransaction {
            execute(
                """
                INSERT INTO drafts (item_id, title, body) VALUES (?, ?, ?)
                ON CONFLICT(item_id) DO UPDATE SET title = excluded.title, body = excluded.body
                """.trimIndent(),
                id, title, body,
            )
        }
    }

    fun update(id: String, title: String, body: String) {
        val displayTitle = requireTitle(title)
        inTransaction {
            val current = requireItem(id)
            if (current.title != displayTitle || current.body != body) {
                execute(
                    "UPDATE items SET title = ?, body = ?, revision = ?, updated_at = ? WHERE id = ?",
                    displayTitle, body, current.revision + 1, WorkspacePlatform.nowMillis(), id,
                )
                recordRevision(id, current.kind)
            }
            execute("DELETE FROM drafts WHERE item_id = ?", id)
        }
    }

    fun assignTag(itemId: String, tagId: String) {
        inTransaction { linkTag(itemId, tagId) }
    }

    fun createAndAssignTag(itemId: String, name: String) {
        val displayName = requireTagName(name)
        val key = searchKey(displayName)
        inTransaction {
            val tagId = findTagId(key) ?: WorkspacePlatform.newId().also { newId ->
                execute("INSERT INTO tags (id, name, name_key) VALUES (?, ?, ?)", newId, displayName, key)
            }
            linkTag(itemId, tagId)
        }
    }

    fun removeTag(itemId: String, tagId: String) {
        inTransaction { execute("DELETE FROM item_tags WHERE item_id = ? AND tag_id = ?", itemId, tagId) }
    }

    fun renameTag(tagId: String, name: String) {
        val displayName = requireTagName(name)
        val key = searchKey(displayName)
        inTransaction {
            val existingId = findTagId(key)
            require(existingId == null || existingId == tagId) { "A tag with that name already exists." }
            execute("UPDATE tags SET name = ?, name_key = ? WHERE id = ?", displayName, key, tagId)
            check(changedRows() != 0) { "This tag is no longer available." }
        }
    }

    fun addReference(boardId: String, sourceId: String, anchor: String = "") {
        inTransaction {
            require(requireItem(boardId).kind == ItemKind.BOARD) { "The destination must be a board." }
            execute(
                """
                INSERT INTO board_refs (id, board_id, source_id, anchor) VALUES (?, ?, ?, ?)
                ON CONFLICT(board_id, source_id, anchor) DO NOTHING
                """.trimIndent(),
                WorkspacePlatform.newId(), boardId, sourceId, anchor.trim(),
            )
            if (changedRows() != 0) recordBoardChange(boardId)
        }
    }

    fun removeReference(referenceId: String) {
        inTransaction {
            val boardId = prepare("SELECT board_id FROM board_refs WHERE id = ?").use { rows ->
                rows.bindText(1, referenceId)
                if (rows.step()) rows.getText(0) else null
            }
            if (boardId != null) {
                execute("DELETE FROM board_refs WHERE id = ?", referenceId)
                recordBoardChange(boardId)
            }
        }
    }

    private fun requireTitle(title: String): String =
        title.trim().also { require(it.isNotEmpty()) { "Enter a title." } }

    private fun requireTagName(name: String): String =
        cleanTag(name).also { require(it.isNotEmpty()) { "Enter a tag name." } }

    private fun SQLiteConnection.requireItem(id: String): WorkspaceItem =
        prepare("SELECT $ITEM_COLUMNS FROM items WHERE id = ?").use { rows ->
            rows.bindText(1, id)
            check(rows.step()) { "This item is no longer available." }
            rows.item()
        }

    private fun SQLiteConnection.findTagId(nameKey: String): String? =
        prepare("SELECT id FROM tags WHERE name_key = ?").use { rows ->
            rows.bindText(1, nameKey)
            if (rows.step()) rows.getText(0) else null
        }

    private fun SQLiteConnection.linkTag(itemId: String, tagId: String) {
        execute(
            """
            INSERT INTO item_tags (item_id, tag_id) VALUES (?, ?)
            ON CONFLICT(item_id, tag_id) DO NOTHING
            """.trimIndent(),
            itemId, tagId,
        )
    }

    private fun SQLiteConnection.recordBoardChange(boardId: String) {
        execute(
            "UPDATE items SET revision = revision + 1, updated_at = ? WHERE id = ?",
            WorkspacePlatform.nowMillis(), boardId,
        )
        recordRevision(boardId, ItemKind.BOARD)
    }

    private fun SQLiteConnection.recordRevision(id: String, kind: ItemKind) {
        execute(
            """
            INSERT INTO item_revisions (item_id, revision, title, body, file_name, updated_at)
            SELECT id, revision, title, body, file_name, updated_at FROM items WHERE id = ?
            """.trimIndent(),
            id,
        )
        if (kind == ItemKind.BOARD) {
            execute(
                """
                INSERT INTO reference_revisions (board_id, revision, reference_id, source_id, anchor)
                SELECT refs.board_id, items.revision, refs.id, refs.source_id, refs.anchor
                FROM board_refs AS refs JOIN items ON items.id = refs.board_id
                WHERE refs.board_id = ?
                """.trimIndent(),
                id,
            )
        }
    }

    private fun SQLiteStatement.item(tags: Set<String> = emptySet()) = WorkspaceItem(
        id = getText(0),
        kind = ItemKind.valueOf(getText(1)),
        title = getText(2),
        body = getText(3),
        fileName = if (isNull(4)) null else getText(4),
        tagIds = tags,
        revision = getLong(5),
        updatedAt = getLong(6),
    )

    private inline fun <T> SQLiteStatement.mapRows(transform: (SQLiteStatement) -> T): List<T> = use { rows ->
        buildList { while (rows.step()) add(transform(rows)) }
    }

    private fun SQLiteConnection.execute(sql: String, vararg args: Any?) {
        prepare(sql).use { statement ->
            for ((i, value) in args.withIndex()) {
                val index = i + 1
                when (value) {
                    null -> statement.bindNull(index)
                    is String -> statement.bindText(index, value)
                    is Long -> statement.bindLong(index, value)
                    else -> error("Unsupported SQLite value.")
                }
            }
            statement.step()
        }
    }

    private fun SQLiteConnection.integer(sql: String): Int = prepare(sql).use { result ->
        check(result.step()) { "SQLite did not return a result." }
        result.getInt(0)
    }

    private fun SQLiteConnection.changedRows() = integer("SELECT changes()")

    private fun <T> inTransaction(write: Boolean = true, block: SQLiteConnection.() -> T): T =
        driver.open(path).use { db ->
            db.execute("PRAGMA busy_timeout = $BUSY_TIMEOUT_MILLIS")
            db.execute("PRAGMA foreign_keys = ON")
            db.ensureSchema()
            db.transaction(write, block)
        }

    private fun SQLiteConnection.ensureSchema() {
        val version = schemaVersion()
        if (version == SCHEMA_VERSION) return
        transaction(write = true) {
            // An adjacent connection can initialize a new file while this writer is waiting.
            if (schemaVersion() == 0) {
                createSchema()
                execute("PRAGMA user_version = $SCHEMA_VERSION")
            }
        }
    }

    private fun SQLiteConnection.schemaVersion(): Int = integer("PRAGMA user_version").also { version ->
        check(version == 0 || version == SCHEMA_VERSION) {
            "A workspace database migration is required from $version to $SCHEMA_VERSION."
        }
    }

    private fun <T> SQLiteConnection.transaction(write: Boolean, block: SQLiteConnection.() -> T): T {
        execute(if (write) "BEGIN IMMEDIATE" else "BEGIN")
        try {
            val result = block()
            execute("COMMIT")
            return result
        } catch (error: Throwable) {
            runCatching { execute("ROLLBACK") }.exceptionOrNull()?.let(error::addSuppressed)
            throw error
        }
    }

    companion object {
        const val DATABASE_NAME = "lecture-workspace.db"
        private const val SCHEMA_VERSION = 1
        private const val INITIAL_REVISION = 1L
        private const val BUSY_TIMEOUT_MILLIS = 5_000
        private const val ITEM_COLUMNS = "id, kind, title, body, file_name, revision, updated_at"
    }
}

internal expect object WorkspacePlatform {
    fun newId(): String
    fun nowMillis(): Long
    fun normalize(text: String): String
}
