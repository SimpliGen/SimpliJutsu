// Prompt guides, inlined as text by the bundler. Node cannot import .md, so tests read the files with fs instead.
import things from '../../guides/things.md';
import motion from '../../guides/motion.md';

export const GUIDES = { things, motion };
