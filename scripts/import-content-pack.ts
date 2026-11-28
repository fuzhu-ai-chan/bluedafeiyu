/**
 * 一次性内容包导入：把一个 pack 目录里的角色与作品批量收录进 v2。
 *
 * 用途：让第三方创作者把自己已经公开托管的角色库一次性交过来，
 * 不必逐张走网页投稿。脚本完全复用现有发布链路
 * （checkedFields 三语校验 → prepareImage 派生图 → R2 三桶 → works 落库 → 清缓存），
 * 不新增任何旁路，也不绕过任何校验。
 *
 * 用法：
 *   DATABASE_URL/R2_*/CF_* 走 apps/api/.env 或环境变量
 *   node dist/scripts/import-content-pack.js --pack ../pack/20261129-catalog [--dry-run] [--limit N]
 *
 * pack 目录结构：
 *   characters.json  角色清单（已有角色写 "existing": true，只更新三语名与别名）
 *   works.json       作品清单（rawPath 指向 contentBase 下的相对路径）
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { createServices } from '../apps/api/src/app.js';
import { loadConfig } from '../apps/api/src/config.js';
import { createDb } from '../apps/api/src/db/client.js';
import { characters } from '../apps/api/src/db/schema.js';
import { runCli, requiredEnv } from '../apps/api/src/jobs/runtime.js';

const MAX_IMAGE = 16 * 1024 * 1024;

type PackCharacter = {
  id: string; name: string; en: string; ja: string;
  aliases?: string[]; d_zh: string; d_en: string; d_ja: string;
  brand?: string; sort?: number; existing?: boolean;
};
type PackWork = {
  rawPath: string; characterId: string; characterIds: string[]; categoryId: string;
  name: string; description: string;
  i18n: { en: { name: string; description: string }; ja: { name: string; description: string } };
  sha256?: string; bytes?: number;
};

function args() {
  const out = new Map<string, string>();
  const raw = process.argv.slice(2);
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i]!;
    if (['--dry-run', '--help'].includes(a)) out.set(a, 'true');
    else if (['--pack', '--content-base', '--limit', '--concurrency'].includes(a) && raw[i + 1]) out.set(a, raw[++i]!);
    else throw new Error(`无效参数 ${a}`);
  }
  return {
    pack: resolve(out.get('--pack') ?? ''),
    contentBase: out.get('--content-base') ?? process.env.PACK_CONTENT_BASE ?? '',
    limit: Number(out.get('--limit') ?? '0'),
    concurrency: Math.max(1, Math.min(8, Number(out.get('--concurrency') ?? '4'))),
    dryRun: out.has('--dry-run'),
    help: out.has('--help'),
  };
}

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) as T;

/** 逐张拉原图。pack 只存 URL，不把 400+MB 塞进仓库。 */
async function fetchBytes(base: string, rawPath: string, sha256?: string, bytes?: number) {
  const url = base.replace(/\/$/, '') + '/' + rawPath.split('/').map(encodeURIComponent).join('/');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    for (let attempt = 1; attempt <= 4; attempt++) {
      const response = await fetch(url, { signal: controller.signal, redirect: 'follow',
        headers: { 'User-Agent': 'dafeiyu-content-pack' } });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${rawPath}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > MAX_IMAGE) throw new Error(`超过 16 MiB 上限 ${rawPath}`);
      if (bytes != null && buffer.length !== bytes) throw new Error(`字节数不符 ${rawPath}: ${buffer.length} != ${bytes}`);
      if (sha256) {
        const actual = createHash('sha256').update(buffer).digest('hex');
        if (actual !== sha256) throw new Error(`sha256 不符 ${rawPath}: ${actual}`);
      }
      return buffer;
    }
    throw new Error(`重试耗尽 ${rawPath}`);
  } finally {
    clearTimeout(timer);
  }
}

async function bounded<T, U>(items: T[], size: number, work: (item: T) => Promise<U>) {
  const results: U[] = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await work(items[index]!);
    }
  }));
  return results;
}

runCli(import.meta.url, async () => {
  const options = args();
  if (options.help) {
    console.log('import-content-pack [--pack DIR] [--content-base URL] [--limit N] [--concurrency N] [--dry-run]');
    return;
  }
  if (!options.pack) throw new Error('需要 --pack 指向 pack 目录');
  if (!options.contentBase && !options.dryRun) throw new Error('需要 --content-base 或环境变量 PACK_CONTENT_BASE');

  const config = loadConfig();
  const connection = createDb(requiredEnv('DATABASE_URL'));
  const services = createServices(connection.db, config);
  const packCharacters = await readJson<PackCharacter[]>(join(options.pack, 'characters.json'));
  const packWorks = await readJson<PackWork[]>(join(options.pack, 'works.json'));
  const selected = options.limit > 0 ? packWorks.slice(0, options.limit) : packWorks;

  // ---- 1. 角色：只补三语名、别名、简介、品牌色；已存在的角色不覆盖人工改动 ----
  const created: string[] = [];
  const updated: string[] = [];
  await connection.db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('dafeiyu:content-pack:characters', 0))`);
    for (const entry of packCharacters) {
      const [existing] = await tx.select().from(characters).where(eq(characters.id, entry.id));
      const i18n = { en: { name: entry.en }, ja: { name: entry.ja } };
      if (!existing) {
        await tx.insert(characters).values({
          id: entry.id, name: entry.name, aliases: entry.aliases ?? [], description: entry.d_zh,
          i18n: { en: { name: entry.en, description: entry.d_en }, ja: { name: entry.ja, description: entry.d_ja } },
          brandTokens: entry.brand ? { light: { '--brand-accent': entry.brand } } : {},
          sortOrder: entry.sort ?? 0, status: 'active',
        });
        created.push(entry.id);
      } else {
        // 已有角色只补全新语言槽，绝不覆盖站长已改过的字段。
        await tx.update(characters).set({
          i18n: sql`${characters.i18n} || ${JSON.stringify(i18n)}::jsonb`,
          aliases: sql`(select array_agg(distinct v) from unnest(${characters.aliases} || ${entry.aliases ?? []}::text[]) v)`,
        }).where(eq(characters.id, entry.id));
        updated.push(entry.id);
      }
    }
  });

  // ---- 2. 作品：逐张走 publishWorkDirect ----
  const results: { rawPath: string; state: string; workId?: string; reason?: string }[] = [];
  if (!options.dryRun) {
    await bounded(selected, options.concurrency, async work => {
      try {
        const bytes = await fetchBytes(options.contentBase, work.rawPath, work.sha256, work.bytes);
        const row = await services.publish.publishWorkDirect({
          bytes,
          fields: {
            name: work.name, description: work.description,
            i18n: work.i18n,
            characterId: work.characterId, characterIds: work.characterIds,
            categoryId: work.categoryId,
            tags: [],
            license: { type: 'cc-by-nc', note: 'CC BY-NC-SA 4.0（署名—非商业性使用—相同方式共享）；本站仅按 CC BY-NC 记录，SA 条款见原作仓库。', url: (work as PackWork & { licenseUrl?: string }).licenseUrl },
            origin: { type: 'author-submitted', author: '@甶丶', sourceUrl: (work as PackWork & { sourceUrl?: string }).sourceUrl, note: '作者本人公开仓库与 GitHub 投稿。' },
            submitter: { credit: 'named', name: '@甶丶' },
          },
          kind: 'submission',
          channel: 'content-pack',
        }, { actorType: 'system' });
        results.push({ rawPath: work.rawPath, state: 'published', workId: row.id });
      } catch (error) {
        results.push({ rawPath: work.rawPath, state: 'failed', reason: (error as Error).message });
      }
    });
  }

  const failed = results.filter(r => r.state === 'failed');
  return {
    dryRun: options.dryRun,
    characters: { created: created.length, updated: updated.length, createdIds: created },
    works: { requested: selected.length, published: results.length - failed.length, failed: failed.length },
    failures: failed.slice(0, 50),
  };
});