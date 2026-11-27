import { Player } from './models';

/** First names, with a last-name initial when two players share a first name ("Liam L.", "Liam B."). */
export function shortNames(players: Pick<Player, 'id' | 'name'>[]): Map<string, string> {
  const parts = (n: string) => n.trim().split(/\s+/);
  const counts = new Map<string, number>();
  for (const p of players) {
    const f = parts(p.name)[0] ?? p.name;
    counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  return new Map(players.map(p => {
    const [f = p.name, ...rest] = parts(p.name);
    return [p.id, (counts.get(f) ?? 0) > 1 && rest.length ? `${f} ${rest[0][0]}.` : f];
  }));
}
