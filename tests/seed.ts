import { seed } from './fixture';
if (!process.argv[2]) throw new Error('Provide an isolated fixture database path.');
console.log(
  JSON.stringify(
    seed(process.argv[2], Number(process.argv[3] || 105), Number(process.argv[4] || 53)),
  ),
);
