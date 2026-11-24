export class SorError extends Error {
  constructor(message) {
    super(message);
    this.name = "SorError";
  }
}
