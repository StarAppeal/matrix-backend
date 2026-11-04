import { Request, Response, NextFunction } from "express";
import { AUTH_COOKIE_NAME } from "../../config/constants";

export const extractTokenFromCookie = (req: Request, _res: Response, next: NextFunction) => {
    if (req.headers.authorization) {
        return next();
    }

    const token = req.cookies?.[AUTH_COOKIE_NAME];

    if (token) {
        req.headers.authorization = `Bearer ${token}`;
    }

    next();
};
