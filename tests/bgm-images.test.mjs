import assert from "node:assert/strict";
import test from "node:test";
import { getLargeCover, getSmallCover, mirrorBangumiImage, normalizeAvatar } from "../src/utils/oos.js";

const cdn = "https://tinygrail.mange.cn/";
const mirror = cdn + "bgm/";

test("mirror public avatars and resize paths without leaking query strings", () => {
  const path = "pic/user/l/000/42/26/422678.jpg";
  for (const scheme of ["http:", "https:", ""]) {
    assert.equal(normalizeAvatar(scheme + "//lain.bgm.tv/" + path + "?123"), mirror + path);
  }
  assert.equal(normalizeAvatar(null), mirror + "pic/user/l/icon.jpg");
  const thumb = "r/400/pic/crt/l/21/74/10716_crt_119ek.jpg";
  assert.equal(getLargeCover("//lain.bgm.tv/" + thumb), mirror + thumb);
  assert.equal(getSmallCover("//lain.bgm.tv/pic/crt/g/f8/b6/38381_crt_0x0bp.jpg"),
    mirror + "pic/crt/m/f8/b6/38381_crt_0x0bp.jpg");
  assert.equal(normalizeAvatar("https://api.bgm.tv/v0/characters/38381/image?type=small"),
    mirror + "character/38381/small.jpg");
});

test("preserve custom assets and reject unrelated paths", () => {
  for (const url of ["//lain.bgm.tv.example/pic/user/l/icon.jpg", "//lain.bgm.tv/pic/crt/l/../a.jpg",
    "//lain.bgm.tv/pic/user/l/a.svg", mirror + "pic/user/l/icon.jpg", "//lain.bgm.tv/js/a.js"]) {
    assert.equal(mirrorBangumiImage(url), url);
  }
  const oss = "https://tinygrail.oss-cn-hangzhou.aliyuncs.com/";
  assert.equal(normalizeAvatar(oss + "avatar/a.png"), cdn + "avatar/a.png!w120");
  assert.equal(getSmallCover(oss + "cover/a.gif"), cdn + "cover/a.gif");
  assert.equal(getLargeCover(oss + "cover/a.jpg"), cdn + "cover/a.jpg!w480");
});
