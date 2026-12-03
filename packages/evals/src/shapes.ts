import { defineShape, type ShapeEntry } from '@neburyx-kit/contracts';
import { checkEvalInputs, checkEvalLabels, evalInputsSchema, evalLabelsSchema } from './format.ts';

/** The shapes of the test-set documents by the name of their schema file. */
export const EVAL_SHAPES: Readonly<Record<string, ShapeEntry>> = {
  'eval-inputs': defineShape(evalInputsSchema, checkEvalInputs),
  'eval-labels': defineShape(evalLabelsSchema, checkEvalLabels),
};
