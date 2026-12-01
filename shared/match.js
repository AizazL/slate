// Finds a list by what the user typed. Shared by the parser ("#watch") and the
// lists module (Claude's tools), with no dependencies so the tool server stays light.
'use strict';

// A list by name or unique prefix, case-insensitive; "-" stands for a space ("#gift-ideas").
function matchList(query, lists = []) {
  const q = String(query || '').trim().toLowerCase().replace(/-/g, ' ');
  if (!q) return null;
  const exact = lists.find((l) => l.name.toLowerCase() === q || l.id === q);
  if (exact) return exact;
  const prefix = lists.filter((l) => l.name.toLowerCase().startsWith(q));
  return prefix.length === 1 ? prefix[0] : null;
}

module.exports = { matchList };
