import pinyin from './pinyin';

export default {
    title: '免费工具',
    domain: '免费工具',
    description: '在线免费工具集合',
    // 工具集合以 /free-tools/ 子路径静态托管，不再依赖独立域名
    url: '/free-tools',
    apiUrl: '',
    pinyin: pinyin,
    development: process.env.NODE_ENV === 'development',
    axios: ''
};
