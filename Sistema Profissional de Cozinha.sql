Create database cozinha_japonesa;

use cozinha_japonesa;

create table pratos (
	id int primary key auto_increment,
    nome varchar(100) not null,
    tipo varchar(100) not null,
    tempo_preparo int
);

DESCRIBE pratos;

SELECT * FROM pratos;

CREATE TABLE cozinheiros (
    id INT PRIMARY KEY AUTO_INCREMENT,
    nome VARCHAR(100) NOT NULL,
    nivel VARCHAR(50),
    especialidade VARCHAR(100)
);

create table preparo (
	id int primary key auto_increment,
    id_prato int,
    id_cozinheiro int,
    data_de_preparo date,
    quantidade int,
	FOREIGN KEY (id_prato) REFERENCES pratos(id),
    FOREIGN KEY (id_cozinheiro) REFERENCES cozinheiros(id)
);

create table ingredientes (
	id int primary key auto_increment,
    nome varchar(100) not null,
    unidade varchar(100) not null,
    estoque_atual int
);



USE cozinha_japonesa;

-- Garante que a tabela receitas existe para ligar pratos aos ingredientes
CREATE TABLE IF NOT EXISTS receitas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    id_prato INT NOT NULL,
    id_ingrediente INT NOT NULL,
    quantidade_necessaria DECIMAL(10, 2) NOT NULL,
    FOREIGN KEY (id_prato) REFERENCES pratos(id) ON DELETE CASCADE,
    FOREIGN KEY (id_ingrediente) REFERENCES ingredientes(id) ON DELETE CASCADE
);

USE cozinha_japonesa;

CREATE TABLE IF NOT EXISTS usuarios (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(120) NOT NULL,
    email VARCHAR(160) NOT NULL UNIQUE,
    senha_hash VARCHAR(255) NOT NULL,
    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

SET @col_pratos := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pratos' AND COLUMN_NAME = 'id_usuario'
);
SET @sql_pratos := IF(@col_pratos = 0,
    'ALTER TABLE pratos ADD COLUMN id_usuario INT NULL, ADD INDEX idx_pratos_usuario (id_usuario)',
    'SELECT 1'
);
PREPARE stmt FROM @sql_pratos; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_ing := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ingredientes' AND COLUMN_NAME = 'id_usuario'
);
SET @sql_ing := IF(@col_ing = 0,
    'ALTER TABLE ingredientes ADD COLUMN id_usuario INT NULL, ADD INDEX idx_ing_usuario (id_usuario)',
    'SELECT 1'
);
PREPARE stmt FROM @sql_ing; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_coz := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cozinheiros' AND COLUMN_NAME = 'id_usuario'
);
SET @sql_coz := IF(@col_coz = 0,
    'ALTER TABLE cozinheiros ADD COLUMN id_usuario INT NULL, ADD INDEX idx_coz_usuario (id_usuario)',
    'SELECT 1'
);
PREPARE stmt FROM @sql_coz; EXECUTE stmt; DEALLOCATE PREPARE stmt;


USE cozinha_japonesa;

SET @col_reset_hash := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME = 'reset_codigo_hash'
);
SET @sql_reset_hash := IF(@col_reset_hash = 0,
    'ALTER TABLE usuarios ADD COLUMN reset_codigo_hash VARCHAR(255) NULL',
    'SELECT 1'
);
PREPARE stmt FROM @sql_reset_hash; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_reset_exp := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME = 'reset_expira_em'
);
SET @sql_reset_exp := IF(@col_reset_exp = 0,
    'ALTER TABLE usuarios ADD COLUMN reset_expira_em BIGINT NULL',
    'SELECT 1'
);
PREPARE stmt FROM @sql_reset_exp; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_reset_tent := (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME = 'reset_tentativas'
);
SET @sql_reset_tent := IF(@col_reset_tent = 0,
    'ALTER TABLE usuarios ADD COLUMN reset_tentativas INT NOT NULL DEFAULT 0',
    'SELECT 1'
);
PREPARE stmt FROM @sql_reset_tent; EXECUTE stmt; DEALLOCATE PREPARE stmt;