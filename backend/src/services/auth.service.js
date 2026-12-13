import { AppError } from '../utils/AppError.js';

export class AuthService {
  constructor(userRepository) { this.userRepository = userRepository; }

  async me(id) {
    const user = await this.userRepository.findById(id);
    if (!user || user.estado !== 'ACTIVO') throw new AppError('Usuario no disponible.', 401, 'USER_UNAVAILABLE');
    return user;
  }
}
