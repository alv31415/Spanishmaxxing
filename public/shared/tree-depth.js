// How much of a breakdown tree is showing. Under the phrase are its words, and under
// a word its parts: the dictionary word it is a form of, prefix, base, ending (and a base can have parts too).
// Pure functions: they only decide what is open, the drawing is in ui/tree.js.

/**
 * The two depths, shallowest first: [value stored in the breakdownDepth setting, label on the
 * buttons above a tree, label in Settings]. Both labels live here so a new depth cannot get one
 * without the other.
 */
export const DEPTHS = [
  ['words', 'Words', 'Words only'],
  ['parts', 'Word parts', 'Words and what they are built from'],
];
const RANK = { words: 0, parts: 1 };

/**
 * What one drawn tree remembers: the depth chosen for the whole tree, plus the nodes you opened or
 * closed by hand since. A node is named by its position ("0.1" = second child of the first word),
 * so the memory survives the tree being fetched again, for instance after you add a card.
 */
export function newTreeState(depth = 'parts') {
  return { depth: depth in RANK ? depth : 'parts', byHand: new Map() };
}

/** Are this node's children showing? Your own click on the node wins over the depth of the whole tree. */
export function isOpen(state, node, path) {
  if (!node.children?.length) return false;
  if (state.byHand.has(path)) return state.byHand.get(path);
  return RANK[state.depth] >= RANK.parts;
}

/** Opens a closed node or closes an open one. Opening shows one more layer: what appears keeps its own state. */
export function toggle(state, node, path) {
  state.byHand.set(path, !isOpen(state, node, path));
}

/** Sets the depth of the whole tree, forgetting what was opened or closed by hand. */
export function setDepth(state, depth) {
  state.depth = depth;
  state.byHand.clear();
}
