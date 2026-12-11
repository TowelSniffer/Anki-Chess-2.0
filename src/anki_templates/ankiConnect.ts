import frontTemplate from '$anki/front.html?raw';
import defaultConfig from '$anki/default_config.json';
import pkg from '../../package.json';

export function generateFrontHtml(userConfig: object): string {
  const finalConfig = { ...defaultConfig, ...userConfig };
  const configString = `window.USER_CONFIG = ${JSON.stringify(finalConfig, null, 2)};`;

  return frontTemplate
    .replace('// __USER_CONFIG__', configString)
    .replaceAll('__VERSION__', pkg.version);
}
