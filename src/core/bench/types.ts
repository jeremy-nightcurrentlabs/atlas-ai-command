// The shapes the benchmark is made of.
export type Category = 'repair' | 'extend' | 'build' | 'data' | 'timing' | 'several-files';
export type Task = {
  id: string; category: Category; title: string;      // title: a few plain words, for the screen
  ask: string;                                        // word for word what the model is asked
  files: Record<string, string>;                      // the project as the model finds it, with tests it can see and run
  /**
   * The hidden checks: a piece of a program that calls check(name, fn) for each. It has load(file), assert and tick() (see grade.ts).
   * The model never sees them: they are laid beside the project only after its work has ended, and nothing of them is kept or told.
   */
  checks: string;
};
