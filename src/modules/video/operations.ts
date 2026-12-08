import { tm } from '../../i18n/messages';
import { VIDEO_KINDS, type OperationDef } from '../../core/types';

/**
 * Video operation definitions. The implementation (and Mediabunny, which
 * reads and writes MP4 and MOV) loads on first use, inside the worker.
 */
const MODULE = 'video';

export const mergeVideos: OperationDef = {
  id: 'video.merge',
  module: MODULE,
  title: 'Merge videos',
  description: 'Join MP4 or MOV clips into one video, in the order shown, without re-encoding: no quality is lost.',
  keywords: ['join', 'combine', 'concatenate', 'append', 'mp4', 'mov', 'clips', 'video'],
  accepts: VIDEO_KINDS,
  cardinality: 'all-to-one',
  minInputs: 2,
  params: [
    {
      key: 'fileName',
      type: 'text',
      label: 'Output file name',
      default: 'merged',
      help: 'The video is saved in the format of the first clip (MP4 or MOV).',
      validate: (v) => (v.trim() ? null : tm('tools.code.enterFileName', 'Enter a file name')),
    },
  ],
  // Read in pieces and written as it goes, to disk for large batches: about one copy of the output.
  memory: (inputs) => inputs.reduce((n, i) => n + i.size, 0) + 32 * 1024 * 1024,
  // The merged video takes the first clip's container.
  outputKind: (input) => (input === 'mov' ? 'mov' : 'mp4'),
  run: async (inputs, params, ctx) => (await import('./merge')).merge(inputs, params, ctx),
};

export const videoOperations: OperationDef[] = [mergeVideos];
