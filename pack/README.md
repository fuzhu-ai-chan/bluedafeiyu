# 内容包 · 2026-11-29

**[@甶丶](https://space.bilibili.com/4168597) 的 AI 娘角色库 · 16 角色 / 215 张**

本目录只是**元数据**，不含图片。图片全部已在他的公开仓库
[`fuzhu-ai-chan/ai-chan-designs`](https://github.com/fuzhu-ai-chan/ai-chan-designs)
以 Raw URL 匿名可取，脚本按 `works.json` 里的 `rawPath` 拼出地址下载。

## 为什么走这个包

v1 的投稿表单有「角色补充」字段（见 `ai-girl-stickers` #19），靠它登记过 Stepfun娘 等新角色。
v2 的表单和 `jobs/issue-reconcile.ts` 的 `parseFields()` 都没有这个字段，
新角色只能落进 `other` 桶；网页投稿有 Turnstile 与 10 次/小时限制，
202 张要跑 20 小时以上。所以改成一个包 + 一条命令。

## 内容

| 文件 | 内容 |
|---|---|
| `characters.json` | 16 个角色。**12 个是新角色**，4 个是站点已有角色（`stepfun` / `hunyuan` / `mimo` / `minimax`），只补三语名与别名 |
| `works.json` | 215 件作品。`characterId` / `categoryId` / 三语 `name` + `description` / `sourceUrl` / `license` 全部给全 |

分类分布：`standing` 125、`setting` 50、`illustration` 40。

角色分布：codex 14、diandian 13、gemma 13、hunyuan 13、liangwenfeng 12、ling 13、
longcat 13、mai 13、mimo 14、minimax 13、moss 17、muse 15、nemotron 13、step 13、
unisound 13、workbuddy 13。

## 授权（关键）

- **所有图片由 AI 生成**，角色设计、配色、服设、三视图校对与文案由 **@甶丶** 完成。
- 采用 **CC BY-NC-SA 4.0**（署名 — 非商业性使用 — 相同方式共享）。
  站点 `WORK_LICENSE_TYPES` 没有 `cc-by-sa` 这一项，所以 `license.type` 记为 `cc-by-nc`，
  并在 `license.note` 与 `license.url` 里写明 SA 条款与全文位置。
- **署名**：`origin.author` = `@甶丶`，`submitter.credit` = `named`，`submitter.name` = `@甶丶`。
- 每张图右下角已有水印 `甶丶 · pixiv 72492206`，不是后加的。
- 性质声明：同人创作，非任何厂商官方授权或背书；著作权与商标权由 @甶丶 保留。

## 怎么跑

```bash
# 1. 先看会做些什么，不写库
node dist/scripts/import-content-pack.js \
  --pack ../pack/20261129-catalog \
  --content-base https://raw.githubusercontent.com/fuzhu-ai-chan/ai-chan-designs/main \
  --dry-run

# 2. 小批量试跑（先 5 张，确认派生图与三语都正常）
node dist/scripts/import-content-pack.js \
  --pack ../pack/20261129-catalog \
  --content-base https://raw.githubusercontent.com/fuzhu-ai-chan/ai-chan-designs/main \
  --limit 5

# 3. 全量
node dist/scripts/import-content-pack.js \
  --pack ../pack/20261129-catalog \
  --content-base https://raw.githubusercontent.com/fuzhu-ai-chan/ai-chan-designs/main \
  --concurrency 4
```

数据源也可以用本地检出（`--content-base` 换成 `file://` 前缀不支持，请把仓库 clone 到本机后用
`--content-base` 指向本地 HTTP 服务，或直接改 `fetchBytes` 走 `readFile`）。

## 脚本做了什么、没做什么

**做**：
- 角色：不存在就插；存在就只合并 `i18n.en` / `i18n.ja` 的空槽与新增别名，**不覆盖站长改过的字段**。
- 作品：逐张 `fetchBytes`（校验 `sha256` 与字节数）→ 交现有 `publishWorkDirect`。
  后者自己会做 `checkedFields` 三语校验、`prepareImage` 生成缩略图与展示图、
  写 R2 三个桶、落 `works` 表、清 CF 缓存。

**没做**：
- 不绕过任何校验。字段不合规照样 422，脚本会把该张记为 `failed` 继续下一张。
- 不写 `submissions` 表（这批不是投稿队列里的东西，是作者自己的成品库）。
- 不删、不改任何已有作品。
- 不动 `AGENTS.md` 里那条「媒体全走 R2」约束：原图仍然进 `dafeiyu-media`。

## 自检

- 215 条三语字段全部通过 `packages/shared` 里的 `trilingualContentSchema` 规则
  （`en` 无汉字、`ja` 无简体残留、无占位文案），0 失败。
- 单张最大 9.18 MB，全部低于 `MAX_IMAGE_BYTES`（16 MiB）。
- 215 张 sha256 互不相同，也与站上现有 2,157 件无一重复。

## 需要站长决定的一件事

`liangwenfeng`（梁文锋娘）属「整活区」。`CONTRIBUTING.md` 写明「真人肖像不收录」，
这个角色是真人衍生的虚构拟人。**如果站长认为不合适，删掉 `characters.json` 里
`liangwenfeng` 那一项和 `works.json` 里 `characterId === "liangwenfeng"` 的 12 条即可**，
其余 203 张不受影响。包内已按整活区单独标注免责声明。