// Text imports: the build inlines the file's contents as a string.
declare module "*.css?raw" {
  const css: string;
  export default css;
}
