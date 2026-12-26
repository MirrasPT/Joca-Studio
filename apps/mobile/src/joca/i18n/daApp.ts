/**
 * Says that a value holds a phrase of the app, such as an error or a state the computer sent, so that it is
 * shown in the app's language. The build (`plugin-babel.cjs`) puts the translation here; a value without this
 * mark is never translated. Never use it on what a person, a model or a program wrote.
 */
export const jocaDaApp = <T>(valor: T): T => valor;
