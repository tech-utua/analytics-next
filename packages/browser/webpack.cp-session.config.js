const path = require('path')
const webpack = require('webpack')
const TerserPlugin = require('terser-webpack-plugin')
const CircularDependencyPlugin = require('circular-dependency-plugin')

const isProd = process.env.NODE_ENV === 'production'

/**
 * Script síncrono do `<head>` (`cp-session.min.js`, AU-792). Importa só a
 * fatia de sessão do SDK (INV-7), nunca o resto. Teto de 4,5 KB gzip no
 * `size-limit` do package.json. Ver docs/conversion-sdk/cp-session-sync.md.
 *
 * @type { import('webpack').Configuration }
 */
const config = {
  stats: process.env.WATCH === 'true' ? 'errors-warnings' : 'minimal',
  mode: process.env.NODE_ENV || 'development',
  devtool: false,
  entry: {
    'cp-session': path.resolve(__dirname, 'src/conversion-sdk/sync-entry.ts'),
  },
  output: {
    filename: isProd ? 'cp-session.min.js' : 'cp-session.js',
    path: path.resolve(__dirname, 'dist/umd'),
    clean: false,
    iife: true,
  },
  target: ['web', 'es2020'],
  node: {
    global: false,
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: [
          {
            loader: 'ts-loader',
            options: {
              configFile: 'tsconfig.build.json',
              transpileOnly: true,
              // O SDK sai em ES5 pelo tsconfig; aqui cada byte conta (4,5 KB):
              // ES2017, o mesmo alvo do webpack, sem rebaixar arrow,
              // template string e classes.
              compilerOptions: { target: 'es2020' },
            },
          },
        ],
      },
    ],
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  optimization: {
    moduleIds: 'deterministic',
    concatenateModules: true,
    usedExports: true,
    minimize: isProd,
    minimizer: [
      new TerserPlugin({
        extractComments: false,
        terserOptions: {
          ecma: 2020,
          mangle: true,
          compress: { passes: 2 },
          output: { comments: false },
        },
      }),
    ],
  },
  plugins: [
    new webpack.EnvironmentPlugin({
      IS_WEBPACK_BUILD: true,
    }),
    new CircularDependencyPlugin({
      failOnError: true,
    }),
  ],
}

module.exports = config
