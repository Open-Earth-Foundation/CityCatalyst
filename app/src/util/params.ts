/**
 * Safely extracts a parameter value from useParams(), handling both string and string[] types
 * @param param - The parameter value from useParams() (can be string | string[] | undefined)
 * @returns The parameter value as a string, or undefined if not available
 */
export const getParamValue = (
  param: string | string[] | undefined,
): string | undefined => {
  if (!param) return undefined;
  return Array.isArray(param) ? param[0] : param;
};

/**
 * Safely extracts a parameter value from useParams() with type assertion to string
 * @param param - The parameter value from useParams() (can be string | string[] | undefined)
 * @returns The parameter value as a string, throws error if not available
 */
export const getParamValueRequired = (
  param: string | string[] | undefined,
): string => {
  const value = getParamValue(param);
  if (!value) {
    throw new Error(`Required parameter is missing or undefined`);
  }
  return value;
};
