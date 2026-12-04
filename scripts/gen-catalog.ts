// 生成内置“博物馆已知铜鼓剖面库” src/data/museum-catalog.json（320 面，八型各 40）。
// 真实部署时该 JSON 可替换为博物馆藏品数据库导出；检索算法只依赖 {curve, features, 元数据}。
// 运行：npm run gen:catalog

import { writeFileSync, mkdirSync } from 'node:fs';
import { DRUM_TYPES, sampleProfileParams, type DrumTypeId } from '../src/drum/archetypes';
import { buildProfile, extractFeatures } from '../src/drum/profile';
import { mulberry32, pick } from '../src/drum/rng';

interface MuseumRecord {
  id: string;
  name: string;
  museum: string;
  typeId: DrumTypeId;
  typeName: string;
  period: string;
  periodRange: string;
  region: string;
  curve: number[];
  features: {
    faceRho: number;
    chestFaceRatio: number;
    chestS: number;
    waistFaceRatio: number;
    waistS: number;
    footAngleDeg: number;
    footStartS: number;
    junction: 'fold' | 'round';
    foldness: number;
  };
}

const TYPE_CODE: Record<DrumTypeId, string> = {
  wanjiaba: 'WJ',
  shizhaishan: 'SZS',
  lengshuichong: 'LSC',
  beiliu: 'BL',
  lingshan: 'LS',
  majiang: 'MJ',
  ximeng: 'XM',
  zunyi: 'ZY',
};

const MUSEUMS: Record<DrumTypeId, string[]> = {
  wanjiaba: ['云南省博物馆', '楚雄州博物馆', '云南省文物考古研究所标本馆'],
  shizhaishan: ['云南省博物馆', '昆明市博物馆', '中国国家博物馆'],
  lengshuichong: ['广西壮族自治区博物馆', '广西民族博物馆', '梧州市博物馆'],
  beiliu: ['玉林市博物馆', '北流市博物馆', '广西壮族自治区博物馆'],
  lingshan: ['灵山博物馆', '钦州市博物馆', '广西民族博物馆'],
  majiang: ['贵州省博物馆', '黔东南州博物馆', '麻江县文物管理所'],
  ximeng: ['普洱市博物馆', '西盟佤族自治县博物馆', '云南省博物馆'],
  zunyi: ['贵州省博物馆', '遵义市博物馆', '铜仁市博物馆'],
};

const NAME_KIND = ['铜鼓', '青铜铜鼓', '铜鼓（传世征集）', '铜鼓（普查登记）'];

function main() {
  const records: MuseumRecord[] = [];
  let globalIdx = 0;
  for (const type of DRUM_TYPES) {
    for (let i = 0; i < 40; i++) {
      const seed = 91000 + globalIdx * 7919;
      const rng = mulberry32(seed);
      const params = sampleProfileParams(type.id, rng);
      const curve64 = buildProfile(params, 64);
      const curve256 = buildProfile(params, 256);
      const f = extractFeatures(curve256);
      const museum = pick(rng, MUSEUMS[type.id]);
      const nameKind = pick(rng, NAME_KIND);
      records.push({
        id: `MG-${TYPE_CODE[type.id]}-${String(i + 1).padStart(3, '0')}`,
        name: `${type.name}${nameKind}`,
        museum,
        typeId: type.id,
        typeName: type.name,
        period: type.period,
        periodRange: type.periodRange,
        region: type.region,
        curve: curve64.rho.map((v) => Number(v.toFixed(5))),
        features: {
          faceRho: Number(f.faceRho.toFixed(4)),
          chestFaceRatio: Number(f.chestFaceRatio.toFixed(4)),
          chestS: Number(f.chestS.toFixed(4)),
          waistFaceRatio: Number(f.waistFaceRatio.toFixed(4)),
          waistS: Number(f.waistS.toFixed(4)),
          footAngleDeg: Number(f.footAngleDeg.toFixed(2)),
          footStartS: Number(f.footStartS.toFixed(4)),
          junction: f.junction,
          foldness: Number(f.foldness.toFixed(3)),
        },
      });
      globalIdx++;
    }
  }
  mkdirSync('src/data', { existOk: true });
  const out = {
    generatedAt: '2026-12-05',
    count: records.length,
    note: '内置参考馆藏剖面库：按八大类型考古形态区间生成的典型剖面样本，用于分型模板与形状检索验证；可替换为真实馆藏数据。',
    records,
  };
  writeFileSync('src/data/museum-catalog.json', JSON.stringify(out, null, 0), 'utf-8');
  console.log(`wrote ${records.length} museum records -> src/data/museum-catalog.json`);
}

main();
