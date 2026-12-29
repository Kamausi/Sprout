# Structured concurrency (from Verse): sync waits for all, race keeps the winner.
fn after(sec: float, label: str) -> str <suspends> {
  sleep(sec)
  label
}

let both = sync {
  after(0.2, "loaded map")
  after(0.1, "loaded players")
}
print(both)

let winner = race {
  after(0.3, "slow server")
  after(0.05, "fast server")
}
print("winner:", winner)

spawn {
  sleep(0.1)
  print("background task finished")
}
print("main keeps going")
