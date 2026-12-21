import type { NightWind } from './night-forecast.ts';
import { formatWindSpeed } from './wind.ts';

export function nightWindLabel(wind: NightWind) {
  const tone = wind.level === '強い' ? 'danger' : wind.level === '弱い' ? 'quiet' : 'medium';
  return `<span class="night-wind-level" data-tone="${tone}">${wind.level}</span>`;
}

export function nightWindSummary(wind: NightWind | undefined, measurements = false) {
  if (!wind) return '';
  const gust = wind.gust === null ? '—（予報値なし）' : `${formatWindSpeed(wind.gust)}${wind.gustComplete ? '' : '（取得分）'}`;
  return `<p class="night-wind-summary">夜間の風（18時〜翌6時） ${nightWindLabel(wind)}
    ${measurements ? `<small>平均 ${formatWindSpeed(wind.average)}・最大瞬間 ${gust}</small>`
      : wind.gust === null ? '<small>平均風速で判定</small>' : ''}</p>`;
}
