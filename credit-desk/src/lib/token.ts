import { errors } from "jose";

/** Whether checking a token failed because of the token itself. Anything else, such as public keys
 * that could not be read, says nothing about who sent it. */
export function tokenIsBad(error: unknown): boolean {
  return [
    errors.JWTClaimValidationFailed,
    errors.JWTExpired,
    errors.JWTInvalid,
    errors.JWSInvalid,
    errors.JWSSignatureVerificationFailed,
    errors.JOSEAlgNotAllowed,
    errors.JOSENotSupported,
    errors.JWKSNoMatchingKey,
  ].some((kind) => error instanceof kind);
}
