import { actualWeather, attachActualWeather, describeActualWeather, getPhotoRecord, savePhotoRecord } from './photo-records.ts';
import type { PhotoRating, PhotoRecord } from './photo-records.ts';
import type { Place } from './places.ts';
import { addDays } from './dates.ts';

export function mountPhotoRecord(root: HTMLElement, place: Place, date: string, today: string) {
  const form = root.querySelector('form')!;
  const went = form.querySelector<HTMLInputElement>('input')!;
  const rating = form.querySelector('select')!;
  const memo = form.querySelector('textarea')!;
  const button = form.querySelector('button')!;
  const status = root.querySelector<HTMLElement>('[role="status"]')!;
  const weather = root.querySelector<HTMLElement>('.photo-weather')!;
  const showWeather = (record?: PhotoRecord) => {
    weather.textContent = record?.weather ? `当日の天気：${describeActualWeather(record.weather)}` : '';
    weather.hidden = !weather.textContent;
  };
  let previous: PhotoRecord | undefined;
  void getPhotoRecord(place, date).then((stored) => {
    previous = stored;
    went.checked = stored?.went ?? false;
    rating.value = stored?.rating ?? '';
    memo.value = stored?.memo ?? '';
    showWeather(stored);
    button.disabled = false;
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    const record: PhotoRecord = { place, date, went: went.checked, rating: rating.value as PhotoRating, memo: memo.value.trim(),
      updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1), weather: previous?.weather };
    try {
      const stored = await savePhotoRecord(record);
      previous = stored ? record : undefined;
      showWeather(previous);
      status.textContent = stored ? '記録を保存しました。' : '記録を消去しました。';
      if (stored && date < today && (!record.weather || (record.weather.source === 'forecast' && date <= addDays(today, -5)))) {
        try {
          const result = await actualWeather(place, date, today);
          await attachActualWeather(record, result);
          previous = { ...record, weather: result };
          showWeather(previous);
        } catch { status.textContent = '記録は保存済みです。当日の天気は取得できませんでした。'; }
      }
    } catch { status.textContent = 'この端末に記録を保存できませんでした。'; }
    finally { button.disabled = false; }
  });
}
