import Vue from 'vue'
import Vuex from 'vuex'

import { createElectronSync } from './electron-sync'

import modules from './modules'

Vue.use(Vuex)

export default new Vuex.Store({
  modules,
  plugins: [
    createElectronSync()
  ],
  strict: false
})
