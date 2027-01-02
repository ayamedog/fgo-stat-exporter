"use strict";

// 合成图像事件只访问同一代的图片地址，无需真实账号、网络或登录票据。
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const {test} = require("node:test");
const inputs = process.argv.slice(2);
if (!inputs.length) inputs.push(path.join(__dirname, "../src/fgo_local_exporter/ui/app.js"));

let shared;
for (const input of inputs) {
  const source = fs.readFileSync(input,"utf8");
  const part = source.match(/function qrDisplay\(\$\) \{[\s\S]*?return \{show, clear\};\s*\}/)[0];
  if (shared) assert.equal(part, shared);
  shared = part;

  function page() {
    const queue = new Map(), urls = [], nodes = {};
    let tick = 0;
    const $ = id => nodes[id] ??= {
      hidden:true,
      addEventListener(name, handler) { this[name] = handler; },
      removeAttribute(name) { delete this[name]; },
      querySelector(tag) { return $(id+"/"+tag); },
    };
    const img = $("qr-image"), badge = $("qr-badge"), reload = $("qr-reload");
    Object.defineProperty(img,"src", {
      set(url) {
        assert.equal(this.referrerPolicy,"no-referrer");
        assert.match(url,/^\/api\/qr\.svg\?generation=[0-9]+&image=[0-9]+$/);
        urls.push(url);
      },
      configurable:false,
    });
    img.removeAttribute = name => assert.equal(name,"src");
    const window = {
      setTimeout(fn,ms) { queue.set(++tick,{fn,ms}); return tick; },
      clearTimeout(id) { queue.delete(id); },
    };
    const display = vm.runInNewContext("("+part+")",{window})($);
    function next(ms) {
      assert.equal(queue.size,1);
      const [[id,task]]=queue;
      assert.equal(task.ms,ms);
      queue.delete(id);
      task.fn();
    }
    return {display, img, badge, reload, urls, queue, next, $};
  }

  test(path.basename(path.dirname(input))+" 首次失败、超时和手动重载均不重新申请登录",()=>{
    const {display,img,badge,reload,urls,queue,next,$}=page();
    display.show(12);
    const stale=img.onload;
    img.onerror();
    assert.equal(badge.hidden,true);
    display.show(12);
    next(500);
    next(6500);
    next(1500);
    img.onerror();
    assert.equal(queue.size,0);
    assert.equal(img.hidden,true);
    assert.match($("qr-empty/b").textContent,/加载失败/);
    assert.equal(reload.hidden,false);
    display.show(12);
    assert.equal(urls.length,3);
    reload.click();
    assert.equal(urls.length,4);
    assert.equal(new Set(urls).size,4);
    assert(urls.every(url=>url.startsWith("/api/qr.svg?generation=12&")));
    stale();
    assert.equal(badge.hidden,true);
    img.onload();
    assert.equal(badge.hidden,false);
    assert.equal(reload.hidden,false);
    assert.equal(queue.size,0);
  });

  test(path.basename(path.dirname(input))+" 切服、过期、取消及迟到回调不能恢复旧码",()=>{
    const {display,img,badge,reload,urls,queue}=page();
    display.show(1);
    const lateLoad=img.onload,lateFailure=img.onerror;
    img.onerror();
    const delayed=[...queue.values()][0].fn;
    display.show(2);
    lateLoad(); lateFailure(); delayed();
    assert.equal(urls.length,2);
    assert.equal(badge.hidden,true);
    assert.match(urls[1],/generation=2&/);
    const latest=img.onload;
    display.clear();
    latest(); delayed(); reload.click();
    assert.equal(queue.size,0);
    assert.equal(urls.length,2);
    assert(img.hidden && badge.hidden && reload.hidden);
  });
}
