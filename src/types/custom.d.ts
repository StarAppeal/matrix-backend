import { DecodedToken } from "../interfaces/decodedToken";
import { IDevice } from "../db/models/device";

declare global {
    declare namespace Express {
        export interface Request {
            payload: DecodedToken;
            device?: IDevice;
        }
    }
}
