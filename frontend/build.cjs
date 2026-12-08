const fs = require('node:fs');
const path = require('node:path');
const sass = require('sass');
const {buildSync} = require('esbuild');

const output = path.resolve(__dirname, '../public/booking');
const fonts = path.dirname(require.resolve('@fontsource/poppins/400.css'));
const fontOutput = path.join(output, 'fonts');
fs.mkdirSync(fontOutput, {recursive: true});

for (const weight of [400, 500, 600]) {
  for (const subset of ['latin', 'latin-ext']) {
    const file = `poppins-${subset}-${weight}-normal.woff2`;
    fs.copyFileSync(path.join(fonts, 'files', file), path.join(fontOutput, file));
  }
}
fs.copyFileSync(path.join(fonts, 'LICENSE'), path.join(fontOutput, 'OFL.txt'));
const result = sass.compile(path.join(__dirname, 'booking.scss'), {style: 'expanded'});
fs.writeFileSync(path.join(output, 'style.css'), result.css + '\n');

buildSync({
  stdin: {contents: 'export { animate } from "motion/mini";', resolveDir: __dirname},
  bundle: true,
  minify: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  globalName: 'HalletMotionEngine',
  banner: {js: '/*!\n' + fs.readFileSync(path.join(__dirname, 'motion-LICENSE.txt'), 'utf8').trim() + '\n*/'},
  outfile: path.resolve(__dirname, '../public/ui/motion.js')
});
