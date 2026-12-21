import { findAlignments } from './map-alignment.ts';
import type { AlignmentMessage, AlignmentQuery } from './map-alignment.ts';

self.onmessage = ({ data }: MessageEvent<AlignmentQuery>) => {
  const send = (message: AlignmentMessage) => self.postMessage(message);
  try {
    send({ results: findAlignments(data, (progress) => send({ progress })) });
  } catch {
    send({ error: true });
  }
};
