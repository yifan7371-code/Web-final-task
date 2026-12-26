// 标签用于识别肉眼看不出的输入，实际断言用原码点，避免编辑器清理空白。
const blanks = ['\u3164', '\u2800', '\uffa0', '\u115f'];
export const textFields = ['title', 'location', 'description'];
export const invisibleCases = blanks.flatMap((char) => {
  const label = 'U+' + char.codePointAt(0).toString(16).toUpperCase();
  return [
    { label, value: char },
    { label: label + '+space/ZW', value: ' \u200b ' + char + '\u200d \u200c ' },
  ];
});

export const visibleInput = {
  title: '  校园 Cafe\u0301 分享会 👩‍💻  ',
  location: '图书馆·A区（东门）',
  description: '  一起写代码！\r\n家庭场 👨‍👩‍👧‍👦，欢迎参加。  ',
};

export const visibleSaved = {
  title: '校园 Café 分享会 👩‍💻',
  location: '图书馆·A区（东门）',
  description: '一起写代码！\n家庭场 👨‍👩‍👧‍👦，欢迎参加。',
};
