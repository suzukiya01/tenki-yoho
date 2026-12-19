import { SearchMoonPhase } from 'astronomy-engine';
import { moonAgeName } from '../moon.ts';
import type { ForecastWeather } from '../weather-data.ts';
import { eventLines, lines } from './lines.ts';
import { characterEvent } from './events.ts';

type Condition = keyof typeof lines;
const pictures = {
  sunny: ['grumpy', 'down'], darkMoon: ['smirk', 'up'], cloudy: ['grumpy', 'curl'],
  rainy: ['mutter', 'down'], snowy: ['shiver', 'curl'], unknown: ['grumpy', 'curl'],
} as const;

export function noonMoon(date: string) {
  const noon = new Date(`${date}T12:00:00+09:00`);
  const previousNewMoon = SearchMoonPhase(0, noon, -30);
  return previousNewMoon ? moonAgeName((+noon - +previousNewMoon.date) / 86400_000) : null;
}

export function characterCondition(weather: ForecastWeather | null, moonAge: number | undefined): Condition | 'unknown' {
  if (weather === '晴れ') return moonAge !== undefined && (moonAge >= 27.5 || moonAge <= 2) ? 'darkMoon' : 'sunny';
  if (weather === 'くもり') return 'cloudy';
  if (weather === '雨') return 'rainy';
  if (weather === '雪') return 'snowy';
  return 'unknown';
}

export function characterState(date: string, weather: ForecastWeather | null, moonAge: number | undefined, taps = 0) {
  const condition = characterCondition(weather, moonAge);
  const [stand, tail] = pictures[condition];
  const event = characterEvent(date);
  if (!event && condition === 'unknown') return { condition, stand, tail, line: '空のご機嫌がわからない。…まあ、どうでもいい' };
  const options = event ? eventLines[event][weather === '雨' || weather === '雪' ? 1 : 0] : lines[condition as Condition];
  let hash = 2166136261;
  for (const letter of `${date}:${condition}${event ?? ''}`) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  return { condition, stand, tail, event, line: options[((hash >>> 0) + taps) % options.length] };
}
