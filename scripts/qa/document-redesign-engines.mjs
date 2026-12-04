// Cross-engine screen/print CSS smoke; fictional demo only.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium,firefox,webkit}=await import(process.env.MYCLINIC_PLAYWRIGHT?pathToFileURL(path.resolve(process.env.MYCLINIC_PLAYWRIGHT)).href:'playwright');
const base=new URL(process.env.MYCLINIC_QA_URL||'http://localhost:5173');
if(base.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(base.hostname))throw Error('Loopback demo only');
const boot=await chromium.launch();const p=await boot.newPage();await p.route('**/*',r=>new URL(r.request().url()).origin===base.origin?r.continue():r.abort());await p.goto(base.origin+'/#/app/billing',{waitUntil:'domcontentloaded'});await p.getByRole('heading',{name:'Billing & collections'}).waitFor();const seed=await p.evaluate(()=>JSON.parse(localStorage.getItem('myclinic.demo.v1')));assert.equal(seed.mode,'demo');await boot.close();
const engines={chromium,firefox,webkit};
if(process.env.MYCLINIC_QA_ENGINE && !engines[process.env.MYCLINIC_QA_ENGINE]) throw Error('Unknown engine');
for(const [name,engine] of Object.entries(engines).filter(([name]) => !process.env.MYCLINIC_QA_ENGINE || process.env.MYCLINIC_QA_ENGINE === name)){
  const browser=await engine.launch();
  for(const theme of ['light','dark']){
    const c=await browser.newContext({viewport:{width:390,height:844},colorScheme:theme});await c.route('**/*',r=>new URL(r.request().url()).origin===base.origin?r.continue():r.abort());
    await c.addInitScript(([s,t])=>{localStorage.setItem('myclinic.demo.v1',JSON.stringify(s));localStorage.setItem('myclinic.theme',t)},[seed,theme]);const page=await c.newPage();page.setDefaultTimeout(30000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`${base.origin}/#/invoice/${seed.invoices[0].id}`,{waitUntil:'domcontentloaded'});await page.locator('.invoice-sheet').waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.emulateMedia({media:'print'});assert.equal(await page.locator('.doc-table-wrap').isVisible(),true);assert.equal(await page.locator('.doc-lines').isVisible(),false);assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),'light');assert.ok(await page.locator('.workspace-print-identity').isVisible());assert.deepEqual(errors,[]);console.log(name,theme,'mobile screen and print CSS OK');await c.close();
  }await browser.close();
}
