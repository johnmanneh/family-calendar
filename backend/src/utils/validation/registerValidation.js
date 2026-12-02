const isBlank = (value) => value === undefined || value === null;

const validateRegister = (data) => {
  const { first_name, last_name, email, password, age, address, occupation } = data;

  if (typeof first_name !== 'string' || !first_name.trim()) {
    return { isValid: false, message: 'First name is required' };
  }

  if (first_name.trim().length > 100) {
    return { isValid: false, message: 'First name must be at most 100 characters' };
  }

  if (typeof last_name !== 'string' || !last_name.trim()) {
    return { isValid: false, message: 'Last name is required' };
  }

  if (last_name.trim().length > 100) {
    return { isValid: false, message: 'Last name must be at most 100 characters' };
  }

  if (typeof email !== 'string' || !email) {
    return { isValid: false, message: 'Email is required' };
  }

  // 100 matches the users.email column
  if (email.length > 100 || !email.includes('@')) {
    return { isValid: false, message: 'Please provide a valid email' };
  }

  if (typeof password !== 'string' || !password) {
    return { isValid: false, message: 'Password is required' };
  }

  if (password.length < 6) {
    return { isValid: false, message: 'Password must be at least 6 characters' };
  }

  // bcrypt only uses the first 72 bytes
  if (password.length > 72) {
    return { isValid: false, message: 'Password must be at most 72 characters' };
  }

  // Optional fields: accept an integer or a digit string ("34") for age
  if (!isBlank(age)) {
    const isInteger = Number.isInteger(age) || (typeof age === 'string' && /^\d{1,3}$/.test(age));
    if (!isInteger || Number(age) < 0 || Number(age) > 120) {
      return { isValid: false, message: 'Age must be a whole number between 0 and 120' };
    }
  }

  if (!isBlank(address) && (typeof address !== 'string' || address.length > 200)) {
    return { isValid: false, message: 'Address must be at most 200 characters' };
  }

  if (!isBlank(occupation) && (typeof occupation !== 'string' || occupation.length > 100)) {
    return { isValid: false, message: 'Occupation must be at most 100 characters' };
  }

  return { isValid: true };
};

module.exports = validateRegister;
