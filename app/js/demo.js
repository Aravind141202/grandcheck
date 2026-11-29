// Judge demo mode: sample data so the whole flow can be tried with no mic and no Tamil.
// All names, numbers and IDs below are made-up samples.
const two = n => String(n).padStart(2, '0');

function hdfcSms(now, minutesAgo, amount, utr) {
  const d = new Date(now - minutesAgo * 60000);
  const date = `${two(d.getDate())}/${two(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`;
  return `AD-HDFCBK: Sent Rs.${amount}.00 From HDFC Bank A/C *4521 To demo.fraud@upi On ${date} at ${two(d.getHours())}:${two(d.getMinutes())} Ref ${utr} Not You? Call your bank`;
}

export const demoSms = now => hdfcSms(now, 18, 48500, '432188901128');
export const demoSecondSms = now => hdfcSms(now, 6, 62000, '432188907734');

export const VOICE = {
  tamil: {
    text: 'Inniki oru police officer video call panni digital arrest nu sonnaaru. Bayathula 48 aayiram anuppitten. Avanga number 98765 43218.',
    en: 'Today a "police officer" video-called me and said "digital arrest". Out of fear I sent 48 thousand. His number is 98765 43218.',
  },
  fix: {
    text: 'Kadaisi number 8 illa, 9.',
    en: 'The last digit is not 8, it is 9.',
  },
  hindi: {
    text: 'एक पुलिस वाले ने वीडियो कॉल करके डिजिटल अरेस्ट बोला। डर के मैंने 48 हज़ार भेज दिए। उसका नंबर 98765 43218 है।',
    en: 'A "policeman" video-called and said "digital arrest". Out of fear I sent 48 thousand. His number is 98765 43218.',
  },
};

export const FAKE_MESSAGE = {
  sender: 'VK-ALERTS',
  text: 'Dear customer, your electricity power will be cut tonight at 9 PM. Update your KYC immediately at bit.ly/eb-kyc',
};
