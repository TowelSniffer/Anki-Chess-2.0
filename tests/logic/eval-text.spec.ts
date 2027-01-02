import { test, expect } from '@playwright/test';
import { readEval } from '$features/pgn/evalText';

test.skip(({ browserName }) => browserName !== 'chromium', 'Logic tests only need Chromium');

test('reads the ways a PGN writes an evaluation', () => {
  expect(readEval('0.3')).toEqual({ text: '+0.30', side: 'w' });
  expect(readEval('+2.35')).toEqual({ text: '+2.35', side: 'w' });
  expect(readEval('-0.4,18')).toEqual({ text: '-0.40', side: 'b' }); // with the depth
  expect(readEval('-12.44')).toEqual({ text: '-12.4', side: 'b' });
  expect(readEval('-0.001')).toEqual({ text: '0.00', side: null });
  expect(readEval('#+1')).toEqual({ text: '#1', side: 'w' });
  expect(readEval('#-3')).toEqual({ text: '#-3', side: 'b' });
  expect(readEval(0.2)).toEqual({ text: '+0.20', side: 'w' });
  expect(readEval(0)).toEqual({ text: '0.00', side: null });
  expect(readEval('')).toBeNull();
  expect(readEval('?')).toBeNull();
  expect(readEval(undefined)).toBeNull();
});
