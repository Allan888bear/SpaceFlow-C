const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const base=process.env.SPACEFLOW_TEST_URL||'http://127.0.0.1:8876/';
const output=process.env.SPACEFLOW_SHOTS;
const unique='v1'+Date.now();
const errors=[];
async function shoot(p,name){
  if(output) await p.screenshot({path:output+'/'+name+'.png',fullPage:true});
}
async function wait(p,selector,text){
  await p.locator(selector).filter({hasText:text}).first().waitFor();
}
async function login(p,user,pw){
  await p.click('#profile');
  await p.fill('#login',user);
  await p.fill('[name=password]',pw);
  await p.click('#loginForm .primary');
  await p.waitForSelector('#dialog',{state:'hidden'});
}
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  const open=async(width=1365,staff=false)=>{
    const p=await browser.newPage({viewport:{width,height:890}});
    p.on('pageerror',e=>{console.log('pageerror',e.message);errors.push(e.message)});
    p.setDefaultTimeout(6000);
    await p.goto(staff?base+'admin':base);
    await p.waitForSelector(staff?'#access':'#camera[data-seat]');
    return p;
  };
  let a,b,t;
  try{
    a=await open(); b=await open(390);
    assert.equal(await a.locator('.seat').count(),96);
    await shoot(a,'desktop');await shoot(b,'mobile');
    await a.click('#expand');await a.click('#next');
    await wait(a,'#viewLabel','D7');await a.keyboard.press('Escape');
    await a.click('#recommend');await a.click('#compare');
    await a.selectOption('#pair0','9');await a.selectOption('#pair1',String(1/9));await a.selectOption('#pair2','9');
    assert(await a.isDisabled('#adopt'));
    await a.selectOption('#pair0','3');await a.selectOption('#pair1','9');await a.selectOption('#pair2','3');
    assert(await a.isEnabled('#adopt'));await shoot(a,'ahp');
    await a.selectOption('#budget','2400');await a.click('#adopt');
    await wait(a,'.total','2,400');
    await a.click('#recommend');await a.selectOption('#budget','99999');await a.click('#adopt');
    await a.click('#plus');
    await a.click('#seat-A4');assert(!(await a.textContent('.detailTitle')).includes('A4, A5'));
    await a.click('#seat-A1');await wait(a,'.detailTitle','A1, A2');
    await a.click('#otherEye');await wait(a,'#otherEye','A2');
    await a.click('#reserve');await a.waitForSelector('#confirm');
    await b.waitForSelector('#seat-A1.held');await b.waitForSelector('#seat-A2.held');
    await shoot(a,'hold');await a.reload();await a.waitForSelector('#reserve .timer');await a.click('#reserve');
    await a.click('#confirm');await wait(a,'#dialogTitle','Booking confirmed');
    await b.waitForSelector('#seat-A1.booked');
    await a.click('#allOrders');await a.click('[data-order]');await a.click('#remove');
    await b.waitForSelector('#seat-A2.free');
    console.log('PASS recommendations, paired seats, preview, reload hold, confirm, live sync, cancel');
    await b.click('#seat-A2');await b.click('#mobileReserve');await b.click('#release');
    await b.click('#profile');await b.click('#swap');await b.fill('[name=name]','Test Member');
    await b.fill('#login',unique);await b.fill('[name=password]','test-only-80');
    await b.click('#loginForm .primary');await b.waitForSelector('dialog',{state:'hidden'});
    await b.click('#seat-A1');await b.click('#mobileReserve');await b.click('#confirm');await b.click('#done');
    await b.click('#profile');await b.click('#logout');await b.waitForSelector('dialog',{state:'hidden'});
    await login(b,unique,'test-only-80');await b.click('#orders');await wait(b,'.ticket','A1');
    await b.click('[data-order]');await b.click('#remove');await b.waitForSelector('dialog',{state:'hidden'});
    await b.click('#profile');await b.click('#logout');await b.waitForSelector('dialog',{state:'hidden'});
    console.log('PASS mobile checkout, release, registration, logout/login, order recovery');
    t=await open(1365,true);
    const signin=async(user,secret)=>{
      await t.fill('#access [name=login]',user);await t.fill('#access [name=password]',secret);
      await t.click('#access .login');
    };
    assert.equal(await t.locator('#reserve,#camera').count(),0);
    assert.equal(await b.locator('#roster,#create,#toggle,#creation').count(),0);
    assert.equal(await b.locator('#room').count(),0);
    const testDate='20'+(30+Math.floor(Math.random()*55))+'-02-03T'+String(10+Math.floor(Math.random()*10))+':20';
    await signin('organizer','Show-2027');await t.waitForSelector('#map.hall');
    assert.equal(await t.locator('#map .cell').count(),96);
    await t.setViewportSize({width:390,height:844});
    assert(!(await t.evaluate(()=>document.body.scrollWidth>innerWidth)));
    await t.click('#toggle');await a.waitForSelector('#reserve:disabled');
    await t.click('#toggle');await a.waitForSelector('#reserve:enabled');
    await t.click('#selected .create');
    await t.fill('[name=title]','Concert '+unique);
    await t.fill('[name=start]',testDate);await t.click('#creation .primary');
    await wait(t,'#title',unique);
    await a.waitForTimeout(1800);await a.click('#chooseDate');await a.locator('.item',{hasText:unique}).click();
    await wait(a,'#title',unique);await a.click('#seat-A1');await a.click('#reserve');
    await t.waitForSelector('#seat-A1.held');await a.click('#confirm');await a.click('#done');
    await t.waitForSelector('#seat-A1.booked');await t.click('#all');await wait(t,'table','Guest');
    const [dl]=await Promise.all([t.waitForEvent('download'),t.click('#list .export')]);
    assert(fs.readFileSync(await dl.path(),'utf8').includes('Guest'));
    await t.reload();await t.waitForSelector('#map.hall');await wait(t,'#title',unique);
    await t.click('#logout');await t.waitForSelector('#access');
    await b.waitForSelector('#profile');
    console.log('PASS admin-only screens, organizer mobile, new event, status, session restore and independent front login');
    assert.deepEqual(errors,[]);
  }catch(e){
    for(const [n,p] of [['a',a],['b',b],['t',t]])if(p){
      console.log(n,(await p.locator('body').innerText()).slice(-430));
      await shoot(p,'error-'+n);
    }
    throw e;
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
