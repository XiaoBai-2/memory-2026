import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("原创部分的个人使用许可不是 MIT，且明确禁止未经授权的转送和转售", () => {
  const license = read("LICENSE");
  assert.match(license, /个人使用许可/);
  assert.doesNotMatch(license, /MIT License|Permission is hereby granted/);
  for (const term of ["仅供购买者本人使用", "转送、转发、公开分享", "转售、倒卖", "未经版权所有者书面授权", "第三方程序"]) {
    assert.ok(license.includes(term), `LICENSE 应包含：${term}`);
  }
  assert.equal(JSON.parse(read("package.json")).license, "SEE LICENSE IN LICENSE");
});

test("购买指南、访问控制指南和 README 不再把原创部分写成 MIT", () => {
  const readme = read("README.md");
  const readmeLicense = readme.slice(readme.lastIndexOf("## 许可"));
  assert.match(readmeLicense, /个人使用许可/);
  assert.doesNotMatch(readmeLicense, /代码以 MIT 许可发布/);
  assert.match(readmeLicense, /此前已按 MIT 许可发布的版本/);

  const purchase = read("docs/购买指南与购买前须知.md");
  assert.match(purchase, /个人使用许可/);
  assert.match(purchase, /问：买了以后可以把离线包发给朋友一起用吗/);
  assert.ok(purchase.includes("不可以。本资料包仅供购买者本人使用"));
  assert.doesNotMatch(purchase, /程序代码采用 MIT 许可/);
  assert.doesNotMatch(purchase, /你的购买授权范围是【待填写/);

  const access = read("docs/访问控制与售卖指南.md");
  assert.doesNotMatch(access, /源代码里的 MIT 许可允许别人使用和再分发/);
  assert.match(access, /购买者仅获得本人使用许可/);
});

test("离线包的第三方提示把应用本身写成个人使用许可，而不是 MIT", () => {
  const builder = read("scripts/offline-build.mjs");
  const start = builder.indexOf('"年度记忆应用本身"');
  const end = builder.indexOf("].join", start);
  assert.ok(start >= 0 && end > start);
  const notice = builder.slice(start, end);
  assert.match(notice, /个人使用许可/);
  assert.match(notice, /仅供购买者本人使用/);
  const qrStart = notice.indexOf('"二维码生成：');
  assert.ok(qrStart > 0, "第三方提示应单列二维码生成库");
  const appNotice = notice.slice(0, qrStart);
  assert.doesNotMatch(appNotice, /许可：MIT/);
  assert.match(notice.slice(qrStart), /qrcode-generator 2\.0\.4/);
  assert.match(notice.slice(qrStart), /许可：MIT/);
});

test("商业服务授权单独说明，并与购买指南和 README 互相指向", () => {
  const commercial = read("docs/商业服务授权说明与模板.md");
  for (const term of [
    "商业服务授权",
    "非独占、不可转让、不可再许可",
    "不得向客户、同行、加盟人员、其他店铺或任何第三方提供本软件的离线安装包",
    "《年度记忆 2026》商业服务授权书",
    "授权编号",
  ]) {
    assert.ok(commercial.includes(term), `商业服务授权说明应包含：${term}`);
  }
  assert.match(read("LICENSE"), /商业服务授权/);
  assert.match(read("README.md"), /商业服务授权说明与模板/);
  assert.match(read("docs/购买指南与购买前须知.md"), /商业服务授权说明与模板/);
  assert.match(read("docs/访问控制与售卖指南.md"), /商业服务授权说明与模板/);
});
