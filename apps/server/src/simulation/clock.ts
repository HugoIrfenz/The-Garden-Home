export class SimulationClock {
  private _simTime: number;
  private _speedMultiplier: number;
  private readonly baseSimSecondsPerRealSecond: number;

  constructor(startSimSeconds: number, simSecondsPerRealSecond: number) {
    this._simTime = Math.floor(startSimSeconds);
    this.baseSimSecondsPerRealSecond = simSecondsPerRealSecond;
    this._speedMultiplier = 1;
  }

  get simTime(): number {
    return this._simTime;
  }

  get speedMultiplier(): number {
    return this._speedMultiplier;
  }

  setSpeedMultiplier(multiplier: number): void {
    this._speedMultiplier = Math.max(0.25, Math.min(10, multiplier));
  }

  reset(startSimSeconds: number): void {
    this._simTime = Math.floor(startSimSeconds);
  }

  advance(realDtSeconds: number): number {
    const deltaSim = Math.round(
      realDtSeconds * this.baseSimSecondsPerRealSecond * this._speedMultiplier
    );
    this._simTime += Math.max(1, deltaSim);
    return this._simTime;
  }
}
