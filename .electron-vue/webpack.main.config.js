'use strict'

const path = require('path')
const { dependencies } = require('../package.json')
const webpack = require('webpack')

const isProduction = process.env.NODE_ENV === 'production'

const mainConfig = {
  mode: isProduction ? 'production' : 'development',
  devtool: isProduction ? false : 'eval-cheap-module-source-map',
  entry: {
    main: path.join(__dirname, '../src/main/index.js')
  },
  externals: [
    ...Object.keys(dependencies || {}),
    /^@electron\/remote(\/.*)?$/
  ],
  node: {
    __dirname: !isProduction,
    __filename: !isProduction
  },
  output: {
    filename: '[name].js',
    library: {
      type: 'commonjs2'
    },
    path: path.join(__dirname, '../dist/electron')
  },
  optimization: {
    emitOnErrors: false
  },
  plugins: [],
  resolve: {
    extensions: ['.js', '.json']
  },
  target: 'electron-main'
}

/**
 * Adjust mainConfig for development settings
 */
if (!isProduction) {
  mainConfig.plugins.push(
    new webpack.DefinePlugin({
      __static: `"${path.join(__dirname, '../static').replace(/\\/g, '\\\\')}"`
    })
  )
}

module.exports = mainConfig
