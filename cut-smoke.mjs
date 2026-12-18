import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'msedge'})
try{
 const p=await browser.newPage()
 p.setDefaultTimeout(5000)
 let writes=0
 p.on('request',r=>{if(r.method()==='PUT')writes++})
 p.on('pageerror',console.error)
 await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + '/app#pon',{waitUntil:'domcontentloaded'})
 await p.click('#layers summary')
 await p.uncheck('[data-layer="ONU"]')
 assert.equal(await p.locator('.pin[title="Cliente 01"]').count(),0)
 for(const [id,total] of [['t',2],['a',1]]){
 await p.click('[data-id="'+id+'"]')
 await p.click('#cut')
 console.log(await p.innerText('.impact'))
 assert.equal(await p.locator('.affected').count(),total)
 await p.click('#exitCut')
 assert.equal(await p.locator('.affected').count(),0)
 await p.click('#back')
 }
 await p.click('#layers summary')
 await p.click('#allLayers')
 assert.equal(await p.locator('.pin[title="Cliente 01"]').count(),1)
 assert.equal(writes,0)
}finally{await browser.close()}
