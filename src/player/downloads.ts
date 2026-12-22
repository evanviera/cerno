// One connection, several files: a client link's review copy, scrub copy and
// sound all read ahead at once. What the viewer waits for goes straight out;
// reading ahead takes turns, the file that would run dry soonest first.

/** How soon a file's bytes are needed: what a chunk plays for, and a head start or handicap, in seconds. */
export interface Pace {
  seconds: number;
  after: number;
}

export class Downloads {
  private busy = 0;
  private urgent = 0;
  private line: { rank: () => number; go: () => void }[] = [];

  constructor(private atOnce: number) {}

  /** Wait for a turn to read ahead. `rank` (seconds until it's needed) is asked again as turns come up. Returns what ends the turn. */
  async turn(rank: () => number): Promise<() => void> {
    await new Promise<void>((go) => {
      this.line.push({ rank, go });
      this.next();
    });
    let over = false;
    return () => {
      if (over) return;
      over = true;
      this.busy -= 1;
      this.next();
    };
  }

  /** The viewer is waiting for this one: nothing new is read ahead until it lands. */
  first(done: Promise<unknown>) {
    this.urgent += 1;
    const over = () => {
      this.urgent -= 1;
      this.next();
    };
    done.then(over, over);
  }

  private next() {
    while (!this.urgent && this.busy < this.atOnce && this.line.length) {
      let best = 0;
      for (let i = 1; i < this.line.length; i += 1) if (this.line[i].rank() < this.line[best].rank()) best = i;
      this.busy += 1;
      this.line.splice(best, 1)[0].go();
    }
  }
}
