"""Check the delivered offline workspace and the platform's entry points."""
import argparse
from pathlib import Path
from zipfile import ZipFile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=["android", "windows"])
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    web = Path("web")
    if args.platform == "android":
        prefix = "assets/"
        required = ["AndroidManifest.xml", "classes.dex"]
    else:
        prefix = "LectureAtlas/app/resources/web/"
        required = [
            "LectureAtlas/LectureAtlas.exe",
            "LectureAtlas/runtime/bin/server/jvm.dll",
            "LectureAtlas/app/resources/windows/WorkspaceWindow.exe",
            "LectureAtlas/app/resources/windows/WebView2Loader.dll",
        ]
    with ZipFile(args.archive) as archive:
        for entry in required:
            if archive.getinfo(entry).file_size == 0:
                raise ValueError(f"Empty packaged file: {entry}")
        for file in web.rglob("*"):
            if file.is_file():
                name = prefix + file.relative_to(web).as_posix()
                if archive.read(name) != file.read_bytes():
                    raise ValueError(f"Packaged file differs from source: {name}")
    print(f"Verified {args.archive}")


if __name__ == "__main__":
    main()
