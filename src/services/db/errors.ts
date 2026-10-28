export class UsernameTakenError extends Error {
    readonly status = 409;

    constructor() {
        super("Username already exists");
        this.name = "UsernameTakenError";
    }
}
