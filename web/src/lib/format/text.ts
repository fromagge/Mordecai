/** Upper-cases the first character for display. Render-time only; never feed the result back into data. */
export const capitalize = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);
