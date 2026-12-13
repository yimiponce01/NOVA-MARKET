import { query } from '../config/database.js';

export class UserRepository {
  async findById(id) {
    const result = await query(`SELECT u.id_usuario,u.nombre,u.apellido,u.dni,u.correo,u.usuario,u.estado,r.nombre AS rol
      FROM usuario u JOIN rol r ON r.id_rol=u.id_rol WHERE u.id_usuario=$1`, [id]);
    return result.rows[0] || null;
  }

  async findByAuthUserId(authUserId) {
    const result = await query(`SELECT u.id_usuario,u.nombre,u.apellido,u.dni,u.correo,u.usuario,u.estado,
      r.nombre AS rol,u.auth_user_id
      FROM usuario u JOIN rol r ON r.id_rol=u.id_rol
      WHERE u.auth_user_id=$1`, [authUserId]);
    return result.rows[0] || null;
  }
}
