import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileScript, parse } from "@vue/compiler-sfc";
import { createSSRApp } from "vue";
import { renderToString } from "@vue/server-renderer";

const { descriptor } = parse(readFileSync(
  new URL("../src/components/FearGreedGauge.vue", import.meta.url), "utf8",
));
const script = compileScript(descriptor, { id: "fear-greed-test", inlineTemplate: true });
const code = script.content.replaceAll('from "vue"', `from ${JSON.stringify(import.meta.resolve("vue"))}`);
const { default: Gauge } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

async function renderGauge(data) {
  return renderToString(createSSRApp(Gauge, { data }));
}

test("gauge renders segmented arc with dot marker, four historical rows with pills, and yearly extremes", async () => {
  for (const source of ["CNN Fear & Greed", "Alternative.me"]) {
    const html = await renderGauge({
      source,
      score: 3,
      label: "极度恐慌",
      previous_close: 0,
      previous_1_week: 15.6,
      previous_1_month: 32,
      previous_1_year: 82,
      yearly_high: { score: 82, date: "2026-08-27" },
      yearly_low: { score: 2, date: "2026-12-05" },
    });
    assert.match(html, /class="fg-gauge-marker"/);
    assert.match(html, /<strong class="fg-gauge-score">3<\/strong>/);
    assert.match(html, /<span class="fg-gauge-label">极度恐慌<\/span>/);

    const history = html.match(/<dl\b[^>]*class="fg-gauge-history"[^>]*>([\s\S]*?)<\/dl>/)[1];
    const pairs = [
      ...history.matchAll(
        /<dt>(.*?)<\/dt><dd[^>]*>[\s\S]*?<span class="fg-val-label">(.*?)<\/span><strong class="fg-val-score">(.*?)<\/strong><\/dd>/g,
      ),
    ].map((match) => [match[1], match[2], match[3]]);
    assert.deepEqual(pairs, [
      ["1天前", "极度恐慌", "0"],
      ["一周前", "极度恐慌", "16"],
      ["一个月前", "恐慌", "32"],
      ["一年前", "极度贪婪", "82"],
    ]);

    const extremes = html.match(/<dl\b[^>]*class="fg-gauge-extremes"[^>]*>([\s\S]*?)<\/dl>/)[1];
    assert.match(extremes, /年度最高值<span> \(2026\/08\/27\)<\/span>[\s\S]*?极度贪婪[\s\S]*?82/);
    assert.match(extremes, /年度最低值<span> \(2026\/12\/05\)<\/span>[\s\S]*?极度恐慌[\s\S]*?2/);
  }
});

test("gauge keeps four placeholders when history is missing or invalid", async () => {
  for (const data of [null, { previous_close: null, previous_1_week: NaN, previous_1_month: Infinity }]) {
    const html = await renderGauge(data);
    const history = html.match(/<dl\b[^>]*class="fg-gauge-history"[^>]*>([\s\S]*?)<\/dl>/)[1];
    assert.equal((history.match(/class="fg-history-empty">—<\/dd>/g) || []).length, 4);
  }
});
