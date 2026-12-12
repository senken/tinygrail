import assert from "node:assert/strict";
import test from "node:test";
import { releases } from "../src/modules/rakuen-home/release-notes/releases.js";

test("更新公告按时间倒序排列，已读标记使用唯一的版本号", () => {
  assert.ok(releases.length > 0);
  assert.equal(new Set(releases.map((release) => release.version)).size, releases.length);
  for (const [index, release] of releases.entries()) {
    assert.match(release.version, /^\d+\.\d+\.\d+$/);
    assert.equal(new Date(release.date).toISOString().slice(0, 10), release.date);
    if (index > 0) assert.ok(releases[index - 1].date >= release.date);
    assert.ok(release.title.trim() && release.summary.trim() && release.sections.length);
    for (const { heading, paragraphs } of release.sections) {
      assert.ok(heading.trim() && paragraphs.length && paragraphs.every((text) => text.trim()));
    }
  }
});
