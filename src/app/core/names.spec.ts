import { shortNames } from './names';

describe('shortNames', () => {
  it('uses first names, adding a last-name initial only when first names clash', () => {
    const m = shortNames([
      { id: 'a', name: 'Liam Larssen' }, { id: 'b', name: 'Liam Berg' }, { id: 'c', name: 'Theo Sandberg' }, { id: 'd', name: 'Zyad' },
    ]);
    expect([...m.values()]).toEqual(['Liam L.', 'Liam B.', 'Theo', 'Zyad']);
  });
});
