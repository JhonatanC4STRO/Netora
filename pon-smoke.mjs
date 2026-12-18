import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'msedge'})
try{
 const p=await browser.newPage()
 p.setDefaultTimeout(5000)
 p.on('pageerror',console.error)
 await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + '/app#pon',{waitUntil:'domcontentloaded'})
 async function tree(n){
 await p.click('#tree')
 assert.match(await p.innerText('#branches'),new RegExp(n+' ONU'))
 assert.match(await p.innerText('#branches'),/Cliente 02/)
 await p.click('#exitTree')
 }
 await tree(2)
 for(const [v,n] of [['',1],['a:1:a',2]]){
 await p.click('[data-id="n"]')
 await p.click('[data-port="1"]')
 await p.selectOption('#strand',v)
 await Promise.all([p.waitForResponse(r=>r.request().method()==='PUT'&&r.ok()),p.click('#plug')])
 await p.reload({waitUntil:'domcontentloaded'})
 await tree(n)
 }
 await p.click('#tree')
 await p.click('[data-step="3"]')
 assert.doesNotMatch(await p.innerText('.path'),/Cliente 01/)
 console.log(await p.innerText('.path'))
}finally{await browser.close()}
