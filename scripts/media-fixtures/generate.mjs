/** 从已校验原件产生小体积衍生样例；FFmpeg / ImageMagick 不需要新增项目依赖。 */
import { copyFile, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { recipes } from './recipes.mjs';
import { checkOriginals, digest, fixtureDirectory, fixturePath, manifest, run } from './support.mjs';

async function generate(base, regenerate) {
  await checkOriginals(base);
  for (const file of manifest.files.filter((item) => item.recipe)) {
    const target = fixturePath(base, file.path);
    if (!regenerate) {
      try {
        const hash = await digest(target);
        console.log(`${hash === file.sha256 ? 'reference' : 'existing'} ${file.path}`);
        continue;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    const recipe = recipes[file.recipe];
    if (!recipe) throw new Error(`unknown recipe: ${file.recipe}`);
    await mkdir(dirname(target), { recursive: true });
    const temporary = `${target}.part-${randomUUID()}${extname(target)}`;
    const input = fixturePath(base, recipe.input);
    try {
      if (recipe.tool === 'copy') await copyFile(input, temporary);
      else if (recipe.tool === 'magick') {
        await run('magick', [input, ...recipe.args, `${recipe.outputPrefix ?? ''}${temporary}`], { timeout: 120_000 });
      } else {
        await run('ffmpeg', ['-v', 'error', '-hide_banner', '-y', '-i', input, ...recipe.args, temporary], { timeout: 120_000 });
      }
      await rename(temporary, target);
      console.log(`generated ${file.path}`);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  console.log('Run verify.mjs to validate decoding, orientation, alpha, animation and Live Photo metadata.');
}

const args = process.argv.slice(2);
await generate(fixtureDirectory(args), args.includes('--regenerate')).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
