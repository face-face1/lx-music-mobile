import { httpGet } from '@/utils/request'
import { downloadFile, stopDownload, temporaryDirectoryPath } from '@/utils/fs'
import { getSupportedAbis, installApk } from '@/utils/nativeModules/utils'
import { APP_PROVIDER_NAME } from '@/config/constant'

// 更新渠道指向本 fork 仓库，避免提示更新到原版
const UPDATE_REPO = 'face-face1/lx-music-mobile'
const UPDATE_APP_NAME = 'lx-music-mobile'

const abis = [
  'arm64-v8a',
  'armeabi-v7a',
  'x86_64',
  'x86',
  'universal',
]

const address = [
  [`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, 'github'],
  [`https://github.com/${UPDATE_REPO}/releases/latest/download/version.json`, 'direct'],
  [`https://raw.githubusercontent.com/${UPDATE_REPO}/master/publish/version.json`, 'direct'],
  [`https://cdn.jsdelivr.net/gh/${UPDATE_REPO}@master/publish/version.json`, 'direct'],
]


const request = async(url, retryNum = 0) => {
  return new Promise((resolve, reject) => {
    httpGet(url, {
      timeout: 10000,
    }, (err, resp, body) => {
      if (err || resp.statusCode != 200) {
        ++retryNum >= 3
          ? reject(err || new Error(resp.statusMessage || resp.statusCode))
          : request(url, retryNum).then(resolve).catch(reject)
      } else resolve(body)
    })
  })
}

const getDirectInfo = async(url) => {
  return request(url).then(info => {
    if (info.version == null) throw new Error('failed')
    return info
  })
}

const getNpmPkgInfo = async(url) => {
  return request(url).then(json => {
    if (!json.versionInfo) throw new Error('failed')
    const info = JSON.parse(json.versionInfo)
    if (info.version == null) throw new Error('failed')
    return info
  })
}

const getGithubReleaseInfo = async(url) => {
  return request(url).then(info => {
    if (!info.tag_name) throw new Error('failed')
    return {
      version: String(info.tag_name).replace(/^v/, ''),
      desc: info.body ?? '',
      history: [],
    }
  })
}

export const getVersionInfo = async(index = 0) => {
  const [url, source] = address[index]
  let promise
  switch (source) {
    case 'direct':
      promise = getDirectInfo(url)
      break
    case 'npm':
      promise = getNpmPkgInfo(url)
      break
    case 'github':
      promise = getGithubReleaseInfo(url)
      break
  }

  return promise.catch(async(err) => {
    index++
    if (index >= address.length) throw err
    return getVersionInfo(index)
  })
}

const getTargetAbi = async() => {
  const supportedAbis = await getSupportedAbis()
  for (const abi of abis) {
    if (supportedAbis.includes(abi)) return abi
  }
  return abis[abis.length - 1]
}
let downloadJobId = null
const noop = (total, download) => {}
let apkSavePath

// RNFS 在 404/异常页面时也会 resolve，需要手动校验状态码与文件大小
const tryDownload = (url, savePath, onDownload) => new Promise((resolve, reject) => {
  let statusCode = 0
  const { jobId, promise } = downloadFile(url, savePath, {
    progressInterval: 500,
    connectionTimeout: 15000,
    readTimeout: 30000,
    begin({ statusCode: code, contentLength }) {
      statusCode = code
      if (code == 200 || code == 206) onDownload(contentLength, 0)
    },
    progress({ contentLength, bytesWritten }) {
      onDownload(contentLength, bytesWritten)
    },
  })
  downloadJobId = jobId
  promise.then((res) => {
    const code = res?.statusCode ?? statusCode
    if (code && code != 200 && code != 206) {
      reject(new Error(`download failed: ${code}`))
      return
    }
    if (!(res?.bytesWritten > 1024 * 1024)) {
      reject(new Error('download failed: file too small'))
      return
    }
    resolve()
  }).catch(reject)
})

const buildDownloadUrls = (version, abi) => {
  const names = [
    `${UPDATE_APP_NAME}-fork-v${version}-${abi}.apk`,
    `${UPDATE_APP_NAME}-v${version}-${abi}.apk`,
  ]
  const urls = names.map(name => `https://github.com/${UPDATE_REPO}/releases/download/v${version}/${name}`)
  // GitHub 下载在国内可能被阻断，追加加速镜像
  for (const mirror of ['https://ghfast.top/', 'https://gh-proxy.com/']) {
    for (const url of [...urls]) urls.push(mirror + url)
  }
  return urls
}

export const downloadNewVersion = async(version, onDownload = noop) => {
  const abi = await getTargetAbi()
  const savePath = temporaryDirectoryPath + '/lx-music-mobile.apk'
  if (downloadJobId) stopDownload(downloadJobId)

  let lastErr
  for (const url of buildDownloadUrls(version, abi)) {
    try {
      await tryDownload(url, savePath, onDownload)
      apkSavePath = savePath
      return updateApp()
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr
}

export const updateApp = async() => {
  if (!apkSavePath) throw new Error('apk Save Path is null')
  await installApk(apkSavePath, APP_PROVIDER_NAME)
}
