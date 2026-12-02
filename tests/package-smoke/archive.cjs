const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { _android } = require('playwright');

const button = (page,name) => page.getByRole('button',{name,exact:true});
async function openBackup(page) {
  await button(page,'Upload').click();
  await button(page,'Library backup…').click();
}
async function restoreBackup(page,filename) {
  await openBackup(page);
  await page.locator('#library-backup input[type=file]').setInputFiles({
    name:'exchange.atlas',mimeType:'application/octet-stream',buffer:await fs.readFile(filename)
  });
  await Promise.all([page.waitForEvent('domcontentloaded'),button(page,'Replace Library').click()]);
  await page.locator('.lc-doc[data-item-kind="map"]').waitFor();
}
async function storeBackup(page,filename) {
  await openBackup(page);
  // The desktop and Android native file pickers differ. Capture the finished
  // file at the OS handoff so both hosts exchange the same bytes in automation.
  await page.evaluate(() => {
    const output = lectureOutput.saveFile;
    lectureOutput.saveFile = async blob => {
      lectureOutput.saveFile = output;
      window.archiveForExchange = await lectureOutput.asDataURL(blob);
    };
  });
  await button(page,'Save backup').click();
  await page.getByText('Backup prepared.',{exact:true}).waitFor();
  const encoded = await page.evaluate(() => {
    const encoded = window.archiveForExchange;
    delete window.archiveForExchange;
    return encoded.split(',')[1];
  });
  await fs.writeFile(filename,Buffer.from(encoded,'base64'));
  await page.locator('#library-backup [data-close]').click();
}
const androidEdit = 'Edited on Android after restoring Windows backup.';
async function verifyAndroidEdit(page) {
  await page.locator('.lc-doc[data-item-kind="note"] .lc-doc-open').click();
  assert.equal(await page.getByLabel('Note body').inputValue(),androidEdit);
  await button(page,'Back').click();
}
async function androidExchange() {
  const [source,destination] = process.argv.slice(2);
  const serial = process.env.ANDROID_SERIAL;
  assert(source && destination && serial?.startsWith('emulator-'),'Specify two archive paths and an isolated Android emulator');
  const device = (await _android.devices({omitDriverInstall:true})).find(d => d.serial() === serial);
  assert(device,'Test emulator unavailable');
  try {
    const page = await (await device.webView({pkg:'com.lectureboard.workspace',timeout:20000})).page();
    await page.reload();
    await page.waitForFunction(() => window.lectureWorkspace && window.lectureCanvas);
    assert(await page.evaluate(async () => (await lectureWorkspace.documents.list()).every(d => d.id.startsWith('jitter-')) &&
      !(await lectureGroups.read()).groups.length && !(await lectureGroups.trashEntries()).length),'Use a fresh emulator Library');
    await restoreBackup(page,source);
    await page.locator('.lc-doc[data-item-kind="map"] .lc-doc-open').click();
    await button(page,'Select Untitled canvas').click(); await button(page,'Open').click();
    const ink = await page.evaluate(async () => (await lectureCanvasStorage.read()).ink);
    assert(ink.some(([,strokes])=>strokes.some(stroke=>stroke.points.length >= 4)));
    await page.locator('[data-action="leave-board"]').click();
    const boardBack = button(page,'Back to Library');
    if (await boardBack.isVisible()) await boardBack.click();
    await button(page,'New').click(); await button(page,'New note').click();
    await page.getByLabel('Note body').fill(androidEdit); await button(page,'Back').click();
    await storeBackup(page,destination);
    console.log('Restored Windows archive, followed the Board reference, edited and backed up on Android');
  } finally { await device.close(); }
}
module.exports = {restoreBackup,storeBackup,verifyAndroidEdit};
if (require.main === module) androidExchange().catch(error => {console.error(error);process.exitCode=1;});
