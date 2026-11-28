import { describe, it, expect } from 'vitest';
import pageButton from '../src/page-button.js';

const { DMT_BUTTON_DEFAULT_POSITION, DMT_BUTTON_MARGIN, dmtButtonPosition, dmtClampButtonPosition, dmtButtonPositionFromRect } = pageButton;

const WINDOW = { width: 1200, height: 800 };
const BUTTON = { width: 170, height: 32 };

describe('where the page button sits', () => {
  it('starts in the bottom right corner, clear of claude.ai\'s message box', () => {
    expect(dmtButtonPosition(undefined)).toEqual({ side: 'right', x: 20, edge: 'bottom', y: 96 });
    expect(dmtButtonPosition(null)).toEqual(DMT_BUTTON_DEFAULT_POSITION);
  });

  it('repairs a stored place that makes no sense', () => {
    expect(dmtButtonPosition({ side: 'up', x: -5, edge: 7, y: 'far' })).toEqual(DMT_BUTTON_DEFAULT_POSITION);
    expect(dmtButtonPosition({ side: 'left', x: 40, edge: 'top', y: 12 })).toEqual({ side: 'left', x: 40, edge: 'top', y: 12 });
  });

  it('remembers a drop by its nearest side and nearest of top and bottom', () => {
    // dropped near the top left
    expect(dmtButtonPositionFromRect({ left: 30, top: 50, ...BUTTON }, WINDOW)).toEqual({ side: 'left', x: 30, edge: 'top', y: 50 });
    // dropped near the bottom right: 1200 - 1000 - 170 = 30 from the right, 800 - 700 - 32 = 68 from the bottom
    expect(dmtButtonPositionFromRect({ left: 1000, top: 700, ...BUTTON }, WINDOW)).toEqual({ side: 'right', x: 30, edge: 'bottom', y: 68 });
    // near the top right
    expect(dmtButtonPositionFromRect({ left: 900, top: 20, ...BUTTON }, WINDOW)).toMatchObject({ side: 'right', edge: 'top' });
  });

  it('so a button parked in a corner stays in that corner when the window changes size', () => {
    const parked = dmtButtonPositionFromRect({ left: 1000, top: 700, ...BUTTON }, WINDOW);
    expect(dmtClampButtonPosition(parked, BUTTON, { width: 2000, height: 1400 })).toEqual(parked);
    expect(dmtClampButtonPosition(parked, BUTTON, { width: 700, height: 500 })).toEqual(parked);
  });

  it('never lets the button leave the window', () => {
    const tiny = { width: 300, height: 200 };
    // 900 from the right would be far off the left edge of a 300-wide window
    expect(dmtClampButtonPosition({ side: 'right', x: 900, edge: 'bottom', y: 600 }, BUTTON, tiny)).toEqual({
      side: 'right', x: 300 - 170 - DMT_BUTTON_MARGIN, edge: 'bottom', y: 200 - 32 - DMT_BUTTON_MARGIN,
    });
    // and it keeps a small margin from the edge it is anchored to
    expect(dmtClampButtonPosition({ side: 'left', x: 0, edge: 'top', y: 0 }, BUTTON, WINDOW)).toEqual({ side: 'left', x: DMT_BUTTON_MARGIN, edge: 'top', y: DMT_BUTTON_MARGIN });
    // dropped half outside: pulled back in
    expect(dmtButtonPositionFromRect({ left: -80, top: 790, ...BUTTON }, WINDOW)).toEqual({ side: 'left', x: DMT_BUTTON_MARGIN, edge: 'bottom', y: DMT_BUTTON_MARGIN });
  });

  it('copes with a window smaller than the button', () => {
    expect(dmtClampButtonPosition({ side: 'right', x: 50, edge: 'bottom', y: 50 }, BUTTON, { width: 100, height: 20 })).toEqual({ side: 'right', x: DMT_BUTTON_MARGIN, edge: 'bottom', y: DMT_BUTTON_MARGIN });
  });
});
