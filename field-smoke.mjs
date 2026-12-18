import {demo,validate} from './public/model.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'msedge'})
try{
 const p=await browser.newPage()
 p.setDefaultTimeout(5000)
 p.on('pageerror',console.error)
 let network=demo(),version=1
 network.nodes[1].kind='ODF'
 network.nodes[2].kind='Roseta'
 network.splices=[]
 await p.route('**/api/demo',async r=>{
 if(r.request().method()==='PUT'){
 const data=r.request().postDataJSON()
 validate(data.network)
 network=data.network;version++
 }
 await r.fulfill({json:{network,version}})
 })
 await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + '/app#demo',{waitUntil:'domcontentloaded'})
 for(const id of ['m','n']){
 await p.click('[data-id="'+id+'"]')
 await p.click('#patchSave')
 await p.waitForSelector('#detach')
 await p.click('#back')
 }
 await p.click('[data-id="t"]')
 await p.fill('#slacka','12')
 await p.fill('#slackb','8')
 await p.click('#reserve button')
 await p.waitForFunction(()=>document.querySelector('#status').innerText.includes('v4'))
 await p.reload({waitUntil:'domcontentloaded'})
 await p.click('#tree')
 await p.click('[data-step="2"]')
 assert.match(await p.innerText('.path'),/Cliente 01/)
 assert.equal(network.cables[0].slackA,12)
 console.log(await p.innerText('.path'))
}finally{await browser.close()}
