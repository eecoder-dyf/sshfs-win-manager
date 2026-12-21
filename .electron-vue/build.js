'use strict'

process.env.NODE_ENV = 'production'

const fs = require('fs')
const path = require('path')
const chalk = require('chalk')
const webpack = require('webpack')

const root = path.join(__dirname, '..')

const doneLog = chalk.bgGreen.white(' DONE ') + ' '
const errorLog = chalk.bgRed.white(' ERROR ') + ' '
const okayLog = chalk.bgBlue.white(' OKAY ') + ' '

if (process.env.BUILD_TARGET === 'clean') clean()
else build()

function removeChildren (dir, keep = () => false) {
  if (!fs.existsSync(dir)) return

  fs.readdirSync(dir)
    .filter(name => !keep(name))
    .forEach(name => fs.rmSync(path.join(dir, name), { recursive: true, force: true }))
}

function clean () {
  removeChildren(path.join(root, 'build'), name => name === 'icons')
  console.log(`\n${doneLog}\n`)
}

async function build () {
  console.log(chalk.yellow.bold('\n  building main & renderer processes...\n'))

  removeChildren(path.join(root, 'dist/electron'), name => name === '.gitkeep')

  // Load configs only after NODE_ENV has been set
  const mainConfig = require('./webpack.main.config')
  const rendererConfig = require('./webpack.renderer.config')

  try {
    const results = await Promise.all([
      pack('main', mainConfig),
      pack('renderer', rendererConfig)
    ])

    results.forEach(result => console.log(result + '\n'))
    console.log(`${okayLog}take it away ${chalk.yellow('`electron-builder`')}\n`)
  } catch (err) {
    console.log(`\n  ${errorLog}${err.message}`)
    console.error(`\n${err.details || ''}\n`)
    process.exit(1)
  }
}

function pack (name, config) {
  return new Promise((resolve, reject) => {
    webpack(config, (err, stats) => {
      if (err) {
        const error = new Error(`failed to build ${name} process`)
        error.details = err.stack || err
        return reject(error)
      }

      const output = stats.toString({ chunks: false, colors: true, modules: false })

      if (stats.hasErrors()) {
        const error = new Error(`failed to build ${name} process`)
        error.details = output
        return reject(error)
      }

      resolve(output)
    })
  })
}
