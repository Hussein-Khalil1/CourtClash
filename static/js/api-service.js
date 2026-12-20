export function generateRuling(roomCode) {
  return fetch("/ai/ruling", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomCode }),
    credentials: "include",
  }).then((res) => res.json());
}
