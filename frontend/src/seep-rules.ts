/** Pure Seep helpers shared by the table UI (suggestions, legality, scoring). */

export type FloorItem = { id: string; kind: 'card' | 'house'; card?: string; value: number; cards?: string[]; owners?: number[]; cemented?: boolean };
export type SeepMove = { action: 'capture' | 'build' | 'break' | 'throw'; floorIds: string[]; houseValue?: number; seep?: boolean };
export type SeepMoves = { capture?: SeepMove; builds: SeepMove[]; break?: SeepMove; throw?: SeepMove; preferred?: SeepMove };

export const suits: Record<string, string> = { C: '♣', D: '♦', H: '♥', S: '♠' };
const suitNames: Record<string, string> = { C: 'clubs', D: 'diamonds', H: 'hearts', S: 'spades' };
const rankNames: Record<string, string> = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };

export function showCard(card: string) {
  const suit = card.slice(-1);
  return `${card.slice(0, -1)}${suits[suit] || suit}`;
}

export function cardName(card: string) {
  const rank = card.slice(0, -1);
  return `${rankNames[rank] || rank} of ${suitNames[card.slice(-1)] || ''}`.trim();
}

export function rankValue(card: string) {
  const rank = card.slice(0, -1);
  return ({ A: 1, J: 11, Q: 12, K: 13 } as Record<string, number>)[rank] || Number(rank);
}

/** Mirrors backend card_points: spades face value, other aces 1, 10 of diamonds 6. */
export function cardPoints(card: string) {
  if (card.endsWith('S')) return rankValue(card);
  if (card.slice(0, -1) === 'A') return 1;
  if (card === '10D') return 6;
  return 0;
}

export function floorCards(item: FloorItem): string[] {
  return item.kind === 'house' ? item.cards || [] : item.card ? [item.card] : [];
}

function canCapture(floor: FloorItem[], value: number) {
  if (floor.some((item) => item.kind === 'house' && item.value === value)) return true;
  return findLooseSubset(floor.filter((item) => item.kind === 'card'), value) !== null;
}

function findLooseSubset(cards: FloorItem[], target: number, start = 0, selected: FloorItem[] = []): FloorItem[] | null {
  const sum = selected.reduce((total, item) => total + item.value, 0);
  if (selected.length && sum === target) return selected;
  if (sum >= target) return null;
  for (let index = start; index < cards.length; index += 1) {
    const item = cards[index];
    if (sum + item.value > target) continue;
    const result = findLooseSubset(cards, target, index + 1, [...selected, item]);
    if (result) return result;
  }
  return null;
}

function looseCaptureGroups(cards: FloorItem[], target: number) {
  const remaining = [...cards];
  const captured: FloorItem[] = [];
  while (true) {
    const group = findLooseSubset(remaining, target);
    if (!group) return captured;
    captured.push(...group);
    const groupIds = new Set(group.map((item) => item.id));
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      if (groupIds.has(remaining[index].id)) remaining.splice(index, 1);
    }
  }
}

function captureSuggestion(floor: FloorItem[], value: number) {
  const loose = floor.filter((item) => item.kind === 'card');
  const groups = looseCaptureGroups(loose, value);
  const house = floor.find((item) => item.kind === 'house' && item.value === value);
  const ids = [...groups.map((item) => item.id), ...(house ? [house.id] : [])];
  if (!ids.length) return null;
  return {
    ids,
    seep: ids.length === floor.length,
  };
}

function canBuildHouse(floor: FloorItem[], hand: string[], houseValue: number) {
  const loose = floor.filter((item) => item.kind === 'card');
  return hand.some((card) => {
    const needed = houseValue - rankValue(card);
    return needed > 0
      && hand.some((keeper) => keeper !== card && rankValue(keeper) === houseValue)
      && findLooseSubset(loose, needed) !== null;
  });
}

export function legalMovesForCard(
  floor: FloorItem[],
  hand: string[],
  card: string,
  team: number | undefined,
  status: string,
  bidValue: number | null,
): SeepMoves {
  const value = rankValue(card);
  const loose = floor.filter((item) => item.kind === 'card');
  const capture = (status !== 'opening' || value === bidValue)
    ? captureSuggestion(floor, value)
    : null;
  const targets = status === 'opening' ? (bidValue ? [bidValue] : []) : [9, 10, 11, 12, 13];
  const blockedByCapture = status === 'playing' && canCapture(floor, value);
  const builds: SeepMove[] = blockedByCapture ? [] : targets.flatMap((target) => {
    const needed = target - value;
    const keeperExists = hand.some((candidate) => candidate !== card && rankValue(candidate) === target);
    const group = needed > 0 && keeperExists ? findLooseSubset(loose, needed) : null;
    return group ? [{ action: 'build' as const, floorIds: group.map((item) => item.id), houseValue: target }] : [];
  });
  const breakHouse = status === 'playing' && !blockedByCapture
    ? floor.find((item) => item.kind === 'house'
      && !item.cemented
      && !(item.owners || []).includes(team as number)
      && item.value + value >= 9
      && item.value + value <= 13
      && hand.some((candidate) => candidate !== card && rankValue(candidate) === item.value + value))
    : undefined;
  const breaking = breakHouse
    ? { action: 'break' as const, floorIds: [breakHouse.id], houseValue: breakHouse.value + value }
    : undefined;
  const openingCanBuild = status === 'opening' && canBuildHouse(floor, hand, bidValue || 0);
  const canThrow = status === 'playing'
    ? !capture
    : status === 'opening' && value === bidValue && !capture && !openingCanBuild;
  const throwing = canThrow ? { action: 'throw' as const, floorIds: [] } : undefined;
  const capturing = capture
    ? { action: 'capture' as const, floorIds: capture.ids, seep: capture.seep }
    : undefined;
  const preferred = capturing || builds[0] || breaking || throwing;
  return { capture: capturing, builds, break: breaking, throw: throwing, preferred };
}

export function suggestionKind(move?: SeepMove): 'capture' | 'seep' | 'build' | 'break' | undefined {
  if (!move || move.action === 'throw') return undefined;
  return move.seep ? 'seep' : move.action;
}
