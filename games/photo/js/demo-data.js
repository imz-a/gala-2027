/* 童年照相馆 · 演示素材（全部为虚构人物，照片由 AI 生成，仅作界面演示） */
window.DEMO_CLASSMATES = [
  {
    id: 'demo-01',
    demo: true,
    name: '林小满',
    age: '4',
    photo: 'assets/demo/demo-01-xiaoman.jpg',
    nowPhoto: '',
    hints: [
      '一笑就漏风，全班最早掉门牙的人。',
      '元旦联欢会永远的气氛组，嗓门最大。',
      '现在也是班里的开心果，人称“小太阳”。'
    ],
    funFact: '据说这张照片拍完，红毛衣上的小绒球就被她揪掉了一颗。'
  },
  {
    id: 'demo-02',
    demo: true,
    name: '周予安',
    age: '5',
    photo: 'assets/demo/demo-02-yuan.jpg',
    nowPhoto: '',
    hints: [
      '小时候戴的眼镜，比脸还大一圈。',
      '班里公认的“技术担当”，投影仪坏了他先上。',
      '拍照时永远站得笔直，像在拍证件照。'
    ],
    funFact: '那副圆眼镜其实是爷爷的老花镜，纯属拍照道具。'
  },
  {
    id: 'demo-03',
    demo: true,
    name: '陈星野',
    age: '4',
    photo: 'assets/demo/demo-03-xingye.jpg',
    nowPhoto: '',
    hints: [
      '这件黄雨衣是童年的战袍，下雨天最开心。',
      '鬼点子最多，课间十分钟能想出新游戏。',
      '看起来乖乖的，其实是个小调皮。'
    ],
    funFact: '拍这张照片时，他正憋着笑，准备一脚踩进水坑里。'
  },
  {
    id: 'demo-04',
    demo: true,
    name: '苏念',
    age: '3',
    photo: 'assets/demo/demo-04-sunian.jpg',
    nowPhoto: '',
    hints: [
      '两颗小揪揪，是妈妈扎了半小时的成果。',
      '拍照从不笑，自带“冷面笑匠”气质。',
      '现在也是班里的文艺担当，黑板报全靠她。'
    ],
    funFact: '镜头刚对准她，她就一本正经地问：“拍完了吗？”'
  },
  {
    id: 'demo-05',
    demo: true,
    name: '顾一舟',
    age: '5',
    photo: 'assets/demo/demo-05-yizhou.jpg',
    nowPhoto: '',
    hints: [
      '小平头配运动服，操场就是他的主场。',
      '门牙“下岗”了，笑起来照样自信。',
      '现在体育课跑得最快，运动会固定报名。'
    ],
    funFact: '他坚称少一颗门牙，吹口哨反而更响。'
  },
  {
    id: 'demo-06',
    demo: true,
    name: '沈知夏',
    age: '4',
    photo: 'assets/demo/demo-06-zhixia.jpg',
    nowPhoto: '',
    hints: [
      '蘑菇头配黄背心，像从年画里走出来的。',
      '拍照时很害羞，熟了以后话最多。',
      '现在是班里细心第一名，作业从不漏交。'
    ],
    funFact: '这件黄背心是妈妈织的，她穿了整整两个冬天。'
  },
  {
    id: 'demo-07',
    demo: true,
    name: '许嘉树',
    age: '4',
    photo: 'assets/demo/demo-07-jiashu.jpg',
    nowPhoto: '',
    hints: [
      '小西装加红领结，幼儿园里的“小教授”。',
      '拍照表情严肃，其实心里在背课文。',
      '现在依旧是班里的学霸担当，讲题超有耐心。'
    ],
    funFact: '领结是借来的，拍完照就被他拿去当蝴蝶玩了。'
  },
  {
    id: 'demo-08',
    demo: true,
    name: '唐可心',
    age: '5',
    photo: 'assets/demo/demo-08-kexin.jpg',
    nowPhoto: '',
    hints: [
      '大红蝴蝶结，是全班最显眼的崽。',
      '笑起来眼睛弯成月牙，感染力满分。',
      '现在是班里的“夸夸群群主”，最会安慰人。'
    ],
    funFact: '她坚持认为，蝴蝶结越大，过年越开心。'
  }
];

window.APP_DEFAULTS = {
  eventTitle: '高三（10）班 · 2027 元旦联欢会',
  modes: {
    party: { label: '自由抢答', timer: 0 },
    challenge: { label: '四选一', timer: 30 }
  },
  timers: [0, 15, 30],
  counts: [5, 8, 10]
};
