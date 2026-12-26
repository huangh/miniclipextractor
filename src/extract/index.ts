import { anyNumber } from './anyNumber';
import { greenLineConsist } from './greenLine';
import type { ExtractType } from './types';

/** The first one is the default. */
export const extractTypes: ExtractType[] = [greenLineConsist, anyNumber];
