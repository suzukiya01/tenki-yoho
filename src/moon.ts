const names = [
  [0, '新月', 'しんげつ'],
  [10, '繊月', 'せんげつ'],
  [20, '三日月', 'みかづき'],
  [40, '夕月', 'ゆうづき'],
  [65, '上弦の月', 'じょうげんのつき'],
  [85, '十日夜の月', 'とおかんやのつき'],
  [110, '十三夜', 'じゅうさんや'],
  [125, '小望月', 'こもちづき'],
  [135, '満月', 'まんげつ'],
  [155, '十六夜', 'いざよい'],
  [165, '立待月', 'たちまちづき'],
  [175, '居待月', 'いまちづき'],
  [185, '寝待月', 'ねまちづき'],
  [195, '更待月', 'ふけまちづき'],
  [210, '下弦の月', 'かげんのつき'],
  [235, '有明月', 'ありあけづき'],
  [275, '晦日月', 'みそかづき'],
] as const;

export function moonAgeName(ageDays: number): { age: number; name: string; reading: string } | null {
  if (!Number.isFinite(ageDays) || ageDays < 0 || ageDays >= 30) return null;
  // Real lunations can exceed 29.5 days. Keep the last name until the next new moon.
  const tenths = Math.round(ageDays * 10);
  let selected: (typeof names)[number] = names[0];
  for (const phase of names) {
    if (phase[0] > tenths) break;
    selected = phase;
  }
  const [, name, reading] = selected;
  return { age: tenths / 10, name, reading };
}
