import { DecodedToken } from "../interfaces/decodedToken";
import { IDevice } from "../db/models/device";
import { IApiKey } from "../db/models/apiKey";

declare global {
    declare namespace Express {
        export interface Request {
            payload: DecodedToken;
            device?: IDevice;
            apiKey?: IApiKey;
        }
    }
}
