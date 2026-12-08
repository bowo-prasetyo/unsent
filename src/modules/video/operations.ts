import { tm } from '../../i18n/messages';
import { AUDIO_KINDS, VIDEO_KINDS, type OperationDef, type ParamDef } from '../../core/types';
import { parseTime } from './io';

/**
 * Video and audio operation definitions. The implementations (and
 * Mediabunny, which reads and writes MP4, MOV, M4A, MP3 and WAV) load on
 * first use, inside the worker. Re-encoding uses the browser's own encoders
 * (WebCodecs): Unsent ships no codec.
 */

const whenDifferent = (what: 'clips' | 'files'): ParamDef => ({
  key: 'whenDifferent',
  type: 'select',
  label: what === 'clips' ? 'When clips differ' : 'When files differ',
  default: 'reencode',
  options: [
    { value: 'reencode', label: 'Re-encode what differs' },
    { value: 'stop', label: 'Stop: join only without re-encoding' },
  ],
  help:
    what === 'clips'
      ? 'Clips recorded with the same settings are always joined without re-encoding. Otherwise only the picture or the sound that differs is re-encoded, to match the first clip.'
      : 'Files with the same format and settings are always joined without re-encoding. Otherwise the sound is re-encoded to match the first file.',
});

const fileName = (fallback: string, help: string): ParamDef => ({
  key: 'fileName',
  type: 'text',
  label: 'Output file name',
  default: fallback,
  help,
  validate: (v) => (v.trim() ? null : tm('tools.code.enterFileName', 'Enter a file name')),
});

const validTime = (blankOk: boolean) => (v: string) =>
  (blankOk && !v.trim()) || parseTime(v) !== null ? null : tm('tools.code.video.badTime', 'Enter a time such as 1:30 or 90 (seconds), or 1:02:03');

const trimParams = (video: boolean): ParamDef[] => [
  { key: 'start', type: 'text', label: 'Start', default: '0:00', placeholder: '0:00', help: 'Minutes and seconds (1:30), seconds (90), or hours too (1:02:03).', validate: validTime(false) },
  { key: 'end', type: 'text', label: 'End', default: '', placeholder: video ? 'End of the video' : 'End of the file', help: 'Leave empty to keep everything after the start.', validate: validTime(true) },
  ...(video
    ? [
        {
          key: 'precision',
          type: 'select',
          label: 'Cut',
          default: 'fast',
          options: [
            { value: 'fast', label: 'Fast, no quality lost' },
            { value: 'exact', label: 'Exact (re-encodes the picture)' },
          ],
          help: 'A fast cut copies the video: the file also holds the second or so before the start (players skip it). An exact cut re-encodes the picture so that the file starts on the very frame.',
        } satisfies ParamDef,
      ]
    : []),
];

// Read in pieces and written as it goes, to disk for large batches: about one copy of the output.
const streamed = (inputs: { size: number }[]) => inputs.reduce((n, i) => n + i.size, 0) + 32 * 1024 * 1024;

export const mergeVideos: OperationDef = {
  id: 'video.merge',
  module: 'video',
  title: 'Merge videos',
  description: 'Join MP4 or MOV clips into one video, in the order shown. Clips recorded with the same settings are joined without re-encoding, so no quality is lost; others are re-encoded to match.',
  keywords: ['join', 'combine', 'concatenate', 'append', 'mp4', 'mov', 'clips', 'video'],
  accepts: VIDEO_KINDS,
  cardinality: 'all-to-one',
  minInputs: 2,
  params: [whenDifferent('clips'), fileName('merged', 'The video is saved in the format of the first clip (MP4 or MOV).')],
  memory: streamed,
  // The merged video takes the first clip's container.
  outputKind: (input) => (input === 'mov' ? 'mov' : 'mp4'),
  run: async (inputs, params, ctx) => (await import('./merge')).merge(inputs, params, ctx),
};

export const trimVideo: OperationDef = {
  id: 'video.trim',
  module: 'video',
  title: 'Trim video',
  description: 'Keep part of a video, from a start time to an end time. A fast cut loses no quality; an exact cut re-encodes the picture.',
  keywords: ['cut', 'clip', 'shorten', 'crop time', 'mp4', 'mov', 'video'],
  accepts: VIDEO_KINDS,
  cardinality: 'each',
  params: trimParams(true),
  memory: streamed,
  outputKind: (input) => input,
  run: async (inputs, params, ctx) => (await import('./trim')).trim(inputs, params, ctx),
};

export const extractAudio: OperationDef = {
  id: 'video.extract-audio',
  module: 'video',
  title: 'Extract audio',
  description: 'Save the sound of a video as an audio file (M4A), copied as it is: no quality is lost.',
  keywords: ['sound', 'audio', 'music', 'm4a', 'aac', 'mp4 to m4a', 'separate', 'rip', 'video'],
  accepts: VIDEO_KINDS,
  cardinality: 'each',
  params: [],
  memory: streamed,
  // AAC and other compressed sound go to M4A; uncompressed sound (some cameras) to WAV.
  outputKind: () => 'm4a',
  run: async (inputs, params, ctx) => (await import('./trim')).extractAudio(inputs, params, ctx),
};

export const mergeAudio: OperationDef = {
  id: 'audio.merge',
  module: 'audio',
  title: 'Merge audio files',
  description: 'Join M4A, MP3 or WAV files into one, in the order shown. Files with the same format and settings are joined without re-encoding, so no quality is lost.',
  keywords: ['join', 'combine', 'concatenate', 'append', 'mp3', 'm4a', 'wav', 'sound', 'audio', 'podcast', 'voice memo'],
  accepts: AUDIO_KINDS,
  cardinality: 'all-to-one',
  minInputs: 2,
  params: [whenDifferent('files'), fileName('merged-audio', 'Saved in the format of the first file. MP3s that need re-encoding are saved as M4A: browsers can’t write MP3.')],
  memory: streamed,
  outputKind: (input) => input,
  run: async (inputs, params, ctx) => (await import('./merge')).merge(inputs, params, ctx, true),
};

export const trimAudio: OperationDef = {
  id: 'audio.trim',
  module: 'audio',
  title: 'Trim audio',
  description: 'Keep part of an M4A, MP3 or WAV file, from a start time to an end time, without re-encoding.',
  keywords: ['cut', 'shorten', 'clip', 'mp3', 'm4a', 'wav', 'sound', 'audio', 'ringtone'],
  accepts: AUDIO_KINDS,
  cardinality: 'each',
  params: trimParams(false),
  memory: streamed,
  outputKind: (input) => input,
  run: async (inputs, params, ctx) => (await import('./trim')).trim(inputs, params, ctx),
};

export const videoOperations: OperationDef[] = [mergeVideos, trimVideo, extractAudio, mergeAudio, trimAudio];
